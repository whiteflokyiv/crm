// Реклама Meta (Facebook/Instagram) для головної: скільки витрачено за період по кожному бренду
// і чи реклама крутиться, чи її треба оплатити. Лише читає дані Meta, нічого в рекламі не змінює.
// Бачать тільки власник і директор (перевірка is_manager).
// Секрет: META_TOKEN — токен системного користувача Meta Business з правом ads_read на рекламні акаунти.
//   supabase secrets set META_TOKEN=...
//   supabase functions deploy meta-ads
// Які акаунти до якого бренду: налаштування settings.key = 'meta_ads' ({ accounts: [{ id: 'act_…', brand: '…' }] }),
// якщо їх немає — список за замовчуванням нижче.
import { createClient } from 'npm:@supabase/supabase-js@2';

const GRAPH = 'https://graph.facebook.com/v21.0';
const DEFAULT_ACCOUNTS = [
  { id: 'act_636585631351258', brand: 'White Flo' },          // WFK
  { id: 'act_779353923236331', brand: 'Broom Room' },         // BRF 2018 USD
  { id: 'act_1142681316584738', brand: 'Broom Room' },        // Broom Room 2022
  { id: 'act_1067019109404175', brand: 'Second Flowers' },    // Second Flowers Kyiv
];
// account_status Meta: 1 активний, 2 вимкнений, 3 є неоплачений борг, 7 перевірка, 8 очікує розрахунку,
// 9 пільговий період (оплата не пройшла), 100/101 закривається/закритий
const STATUS: Record<number, { label: string; pay?: boolean; off?: boolean }> = {
  1: { label: 'Активний' }, 2: { label: 'Вимкнений', off: true }, 3: { label: 'Борг: потрібна оплата', pay: true, off: true },
  7: { label: 'На перевірці Meta', off: true }, 8: { label: 'Очікує розрахунку', pay: true }, 9: { label: 'Оплата не пройшла', pay: true },
  100: { label: 'Закривається', off: true }, 101: { label: 'Закритий', off: true },
};
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: manager } = await userClient.rpc('is_manager');
    if (!manager) return json({ error: 'Немає доступу' }, 403);

    const token = Deno.env.get('META_TOKEN');
    if (!token) return json({ error: 'no_token' }, 200);

    const body = await req.json().catch(() => ({}));
    const from = isDate(body.from) ? body.from : new Date().toISOString().slice(0, 10);
    const to = isDate(body.to) ? body.to : from;

    const { data: st } = await userClient.from('settings').select('value').eq('key', 'meta_ads').maybeSingle();
    const accounts: { id: string; brand: string }[] = Array.isArray(st?.value?.accounts) && st.value.accounts.length ? st.value.accounts : DEFAULT_ACCOUNTS;

    const g = async (path: string, params: Record<string, string>) => {
      const u = new URL(GRAPH + path);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      u.searchParams.set('access_token', token);
      const r = await fetch(u);
      const b = await r.json().catch(() => ({}));
      if (!r.ok || b.error) throw new Error(b?.error?.message || `Meta ${r.status}`);
      return b;
    };

    // курс у гривнях: Монобанк, колонка «Продаж» (rateSell); якщо Монобанк недоступний — курс НБУ
    const rates: Record<string, number> = { UAH: 1 };
    let rateSource: 'mono' | 'nbu' | null = null;
    try {
      const mono = await (await fetch('https://api.monobank.ua/bank/currency')).json();
      const codes: Record<number, string> = { 840: 'USD', 978: 'EUR' };
      for (const x of Array.isArray(mono) ? mono : []) {
        if (x.currencyCodeB === 980 && codes[x.currencyCodeA] && Number(x.rateSell) > 0) rates[codes[x.currencyCodeA]] = Number(x.rateSell);
      }
      if (rates.USD) rateSource = 'mono';
    } catch { /* Монобанк недоступний або обмежив запити */ }
    if (!rateSource) {
      try {
        const nbu = await (await fetch('https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json')).json();
        for (const x of nbu) rates[x.cc] = Number(x.rate);
        if (rates.USD) rateSource = 'nbu';
      } catch { /* без курсу покажемо лише у валюті акаунта */ }
    }

    const rows = await Promise.all(accounts.map(async (a) => {
      try {
        const [acc, ins, camps] = await Promise.all([
          g(`/${a.id}`, { fields: 'name,currency,account_status,disable_reason,amount_spent,spend_cap,balance,is_prepay_account' }),
          g(`/${a.id}/insights`, { fields: 'spend', time_range: JSON.stringify({ since: from, until: to }), level: 'account' }),
          g(`/${a.id}/campaigns`, { fields: 'id', effective_status: JSON.stringify(['ACTIVE']), limit: '50' }),
        ]);
        const spend = Number(ins?.data?.[0]?.spend || 0);
        const status = STATUS[Number(acc.account_status)] || { label: `Статус ${acc.account_status}` };
        const active = (camps?.data || []).length;
        // ліміт витрат акаунта: скільки ще можна витратити (значення Meta в центах)
        const capLeft = Number(acc.spend_cap) > 0 ? (Number(acc.spend_cap) - Number(acc.amount_spent)) / 100 : null;
        const capOut = capLeft != null && capLeft <= 0;
        const state = status.pay || capOut ? 'pay' : status.off ? 'off' : active ? 'running' : 'stopped';
        const rate = rates[acc.currency] ?? null;
        return {
          id: a.id, brand: a.brand, name: acc.name, currency: acc.currency, spend,
          spend_uah: rate == null ? null : Math.round(spend * rate * 100) / 100,
          active_campaigns: active, state, status: capOut ? 'Вичерпано ліміт витрат' : status.label,
          cap_left: capLeft, prepay: !!acc.is_prepay_account,
        };
      } catch (e) {
        return { id: a.id, brand: a.brand, error: String((e as Error).message || e) };
      }
    }));
    return json({ from, to, rate_usd: rates.USD ?? null, rate_source: rateSource, accounts: rows, at: new Date().toISOString() });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
