// Реклама Meta (Facebook/Instagram) для головної: скільки витрачено за період по кожному бренду,
// скільки переписок принесла реклама і чи реклама крутиться, чи її треба оплатити.
// Лише читає дані Meta, нічого в рекламі не змінює. Бачать тільки власник і директор (перевірка is_manager).
//
// Секрети функції:
//   META_TOKEN  — токен системного користувача Meta Business з правом ads_read на рекламні акаунти;
//   MINFIN_KEY  — (необов'язково) ключ API minfin.com.ua для курсу міжбанку на старі дати.
// Які акаунти до якого бренду: налаштування settings.key = 'meta_ads' ({ accounts: [{ id: 'act_…', brand: '…' }] }),
// якщо їх немає — список за замовчуванням нижче.
//
// Курс у гривнях рахується на КОЖЕН день періоду окремо (витрати Meta беруться по днях):
//   1) курс Монобанку «Продаж» на цей день (таблиця fx_rates, її щодня наповнює pg_cron, див. fx-rates.sql);
//   2) якщо на день курсу Монобанку немає — середнє між найближчими днями, на які він є (до 7 днів);
//   3) якщо поруч теж немає — міжбанк «Продаж» з minfin.com.ua на цей день (потрібен MINFIN_KEY);
//   4) якщо й цього немає — офіційний курс НБУ на цей день.
// Виклик з заголовком x-poll-key (pg_cron) лише записує поточний курс Монобанку в fx_rates.
import { createClient } from 'npm:@supabase/supabase-js@2';

const GRAPH = 'https://graph.facebook.com/v21.0';
const DEFAULT_ACCOUNTS = [
  { id: 'act_636585631351258', brand: 'White Flo' },          // WFK
  { id: 'act_779353923236331', brand: 'Broom Room' },         // BRF 2018 USD
  { id: 'act_1067019109404175', brand: 'Second Flowers' },    // Second Flowers Kyiv
];
// account_status Meta: 1 активний, 2 вимкнений, 3 є неоплачений борг, 7 перевірка, 8 очікує розрахунку,
// 9 пільговий період (оплата не пройшла), 100/101 закривається/закритий
const STATUS: Record<number, { label: string; pay?: boolean; off?: boolean }> = {
  1: { label: 'Активний' }, 2: { label: 'Вимкнений', off: true }, 3: { label: 'Борг: потрібна оплата', pay: true, off: true },
  7: { label: 'На перевірці Meta', off: true }, 8: { label: 'Очікує розрахунку', pay: true }, 9: { label: 'Оплата не пройшла', pay: true },
  100: { label: 'Закривається', off: true }, 101: { label: 'Закритий', off: true },
};
// переписки, які Meta зараховує рекламі (людина написала в Direct / Messenger після реклами, вікно 7 днів)
const CONV_ACTION = 'onsite_conversion.messaging_conversation_started_7d';
const MONO_CODES: Record<number, string> = { 840: 'USD', 978: 'EUR' };
const MAX_MINFIN_DAYS = 40;     // скільки днів за один запит можна взяти з minfin, решта — НБУ

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-poll-key' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const kyivToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
const r4 = (n: number) => Math.round(n * 10000) / 10000;

// deno-lint-ignore no-explicit-any
type Admin = any;

// поточний курс Монобанку «Продаж» → fx_rates на сьогодні (за Києвом)
async function saveMonoToday(admin: Admin): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const r = await fetch('https://api.monobank.ua/bank/currency');
  if (!r.ok) return out;
  const mono = await r.json().catch(() => []);
  for (const x of Array.isArray(mono) ? mono : []) {
    const cc = MONO_CODES[x.currencyCodeA];
    if (x.currencyCodeB === 980 && cc && Number(x.rateSell) > 0) out[cc] = Number(x.rateSell);
  }
  const day = kyivToday();
  const rows = Object.entries(out).map(([ccy, rate]) => ({ day, ccy, rate, source: 'mono', updated_at: new Date().toISOString() }));
  if (rows.length) await admin.from('fx_rates').upsert(rows, { onConflict: 'day,ccy' });
  return out;
}

// міжбанк «Продаж» (ask) з minfin на дату: останнє значення дня
async function minfinAsk(key: string, day: string, ccy: string): Promise<number | null> {
  try {
    const r = await fetch(`https://api.minfin.com.ua/mb/${key}/${day}/?currency=${ccy.toLowerCase()}`);
    if (!r.ok) return null;
    const b = await r.json();
    const list = (Array.isArray(b) ? b : Object.values(b || {})) as { date?: string; pointDate?: string; ask?: string; currency?: string }[];
    const xs = list.filter(x => (x.currency || '').toLowerCase() === ccy.toLowerCase() && Number(x.ask) > 0)
      .sort((a, c) => String(a.pointDate || a.date).localeCompare(String(c.pointDate || c.date)));
    return xs.length ? Number(xs[xs.length - 1].ask) : null;
  } catch { return null; }
}

// офіційний курс НБУ на кожен день діапазону
async function nbuRange(from: string, to: string, ccy: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  try {
    const f = from.replaceAll('-', ''), t = to.replaceAll('-', '');
    const r = await fetch(`https://bank.gov.ua/NBU_Exchange/exchange_site?start=${f}&end=${t}&valcode=${ccy.toLowerCase()}&sort=exchangedate&order=asc&json`);
    const b = await r.json();
    for (const x of Array.isArray(b) ? b : []) {
      const [d, m, y] = String(x.exchangedate).split('.');
      if (y && Number(x.rate) > 0) out[`${y}-${m}-${d}`] = Number(x.rate);
    }
  } catch { /* без НБУ */ }
  return out;
}

type RateInfo = { rate: number; source: 'mono' | 'mono_avg' | 'interbank' | 'nbu' };

// курс на кожен потрібний день для однієї валюти
async function resolveRates(admin: Admin, ccy: string, days: string[], liveToday?: number): Promise<Record<string, RateInfo>> {
  const res: Record<string, RateInfo> = {};
  if (!days.length) return res;
  if (ccy === 'UAH') { for (const d of days) res[d] = { rate: 1, source: 'mono' }; return res; }
  const sorted = [...days].sort(), lo = addDays(sorted[0], -7), hi = addDays(sorted[sorted.length - 1], 7);
  const { data } = await admin.from('fx_rates').select('day,rate,source').eq('ccy', ccy).gte('day', lo).lte('day', hi).order('day');
  const db: { day: string; rate: number; source: string }[] = data || [];
  const mono = db.filter(x => x.source === 'mono').map(x => ({ day: String(x.day), rate: Number(x.rate) }));
  const cached: Record<string, Record<string, number>> = { interbank: {}, nbu: {} };
  for (const x of db) if (cached[x.source]) cached[x.source][String(x.day)] = Number(x.rate);

  const missing: string[] = [];
  for (const d of days) {
    const exact = mono.find(x => x.day === d);
    if (exact) { res[d] = { rate: exact.rate, source: 'mono' }; continue; }
    if (liveToday && d === kyivToday()) { res[d] = { rate: liveToday, source: 'mono' }; continue; }
    const near = mono.filter(x => Math.abs(dayDiff(x.day, d)) <= 7);
    const prev = near.filter(x => x.day < d).pop(), next = near.find(x => x.day > d);
    let pick = prev && next ? [prev, next] : near.sort((a, c) => Math.abs(dayDiff(a.day, d)) - Math.abs(dayDiff(c.day, d))).slice(0, 2);
    if (pick.length) { res[d] = { rate: r4(pick.reduce((s, x) => s + x.rate, 0) / pick.length), source: 'mono_avg' }; continue; }
    missing.push(d);
  }
  if (!missing.length) return res;

  // міжбанк з minfin (з кешем у fx_rates), решта — НБУ
  const key = Deno.env.get('MINFIN_KEY');
  const toSave: { day: string; ccy: string; rate: number; source: string }[] = [];
  let still: string[] = [];
  if (key) {
    const fromCache = missing.filter(d => cached.interbank[d]);
    for (const d of fromCache) res[d] = { rate: cached.interbank[d], source: 'interbank' };
    const ask = missing.filter(d => !cached.interbank[d]);
    const now = ask.slice(-MAX_MINFIN_DAYS);
    still = ask.slice(0, ask.length - now.length);
    for (let i = 0; i < now.length; i += 8) {
      const part = now.slice(i, i + 8);
      const vals = await Promise.all(part.map(d => minfinAsk(key, d, ccy)));
      part.forEach((d, k) => {
        if (vals[k]) { res[d] = { rate: vals[k]!, source: 'interbank' }; if (d < kyivToday()) toSave.push({ day: d, ccy, rate: vals[k]!, source: 'interbank' }); }
        else still.push(d);
      });
    }
  } else still = missing;

  if (still.length) {
    const s = [...still].sort();
    const nbu = { ...cached.nbu, ...(s.some(d => !cached.nbu[d]) ? await nbuRange(s[0], s[s.length - 1], ccy) : {}) };
    for (const d of still) {
      // НБУ не публікує курс на вихідні — беремо останній попередній
      let v: number | undefined, x = d;
      for (let k = 0; k < 5 && v == null; k++, x = addDays(x, -1)) v = nbu[x];
      if (v) { res[d] = { rate: v, source: 'nbu' }; if (nbu[d] && !cached.nbu[d] && d < kyivToday()) toSave.push({ day: d, ccy, rate: nbu[d], source: 'nbu' }); }
    }
  }
  // кеш міжбанку і НБУ лише там, де курсу Монобанку немає (первинний ключ day+ccy: mono не перезаписуємо)
  if (toSave.length) await admin.from('fx_rates').upsert(toSave, { onConflict: 'day,ccy', ignoreDuplicates: true });
  return res;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // pg_cron: лише записати поточний курс Монобанку
    const pollKey = req.headers.get('x-poll-key');
    if (pollKey) {
      const { data: ok } = await admin.rpc('check_poll_key', { k: pollKey });
      if (!ok) return json({ error: 'bad key' }, 403);
      return json({ saved: await saveMonoToday(admin), day: kyivToday() });
    }

    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: manager } = await userClient.rpc('is_manager');
    if (!manager) return json({ error: 'Немає доступу' }, 403);

    const token = Deno.env.get('META_TOKEN');
    if (!token) return json({ error: 'no_token' }, 200);

    const body = await req.json().catch(() => ({}));
    const from = isDate(body.from) ? body.from : kyivToday();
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
    // витрати і переписки по днях (з усіма сторінками відповіді)
    const daily = async (id: string) => {
      const out: { day: string; spend: number; conv: number }[] = [];
      let b = await g(`/${id}/insights`, { fields: 'spend,actions', time_range: JSON.stringify({ since: from, until: to }), time_increment: '1', level: 'account', limit: '500' });
      for (let page = 0; page < 20; page++) {
        for (const x of b?.data || []) {
          const conv = (x.actions || []).find((a: { action_type: string }) => a.action_type === CONV_ACTION);
          out.push({ day: x.date_start, spend: Number(x.spend || 0), conv: Number(conv?.value || 0) });
        }
        const next = b?.paging?.next;
        if (!next) break;
        const r = await fetch(next); b = await r.json().catch(() => ({}));
        if (b?.error) throw new Error(b.error.message);
      }
      return out;
    };

    // сьогоднішній курс Монобанку, якщо його ще не записано (не чекаємо pg_cron)
    const today = kyivToday();
    let live: Record<string, number> = {};
    if (from <= today && to >= today) {
      const { count } = await admin.from('fx_rates').select('day', { count: 'exact', head: true }).eq('day', today).eq('source', 'mono');
      if (!count) live = await saveMonoToday(admin).catch(() => ({}));
    }

    const raw = await Promise.all(accounts.map(async (a) => {
      try {
        const [acc, days, camps] = await Promise.all([
          g(`/${a.id}`, { fields: 'name,currency,account_status,disable_reason,amount_spent,spend_cap,balance,is_prepay_account' }),
          daily(a.id),
          g(`/${a.id}/campaigns`, { fields: 'id', effective_status: JSON.stringify(['ACTIVE']), limit: '50' }),
        ]);
        return { a, acc, days, camps };
      } catch (e) {
        return { a, error: String((e as Error).message || e) };
      }
    }));

    // курси на всі дні з витратами, по кожній валюті
    const need: Record<string, Set<string>> = {};
    for (const x of raw) if (!('error' in x) || !x.error) for (const d of (x as any).days) if (d.spend > 0) (need[(x as any).acc.currency] ||= new Set()).add(d.day);
    const rates: Record<string, Record<string, RateInfo>> = {};
    for (const [ccy, set] of Object.entries(need)) rates[ccy] = await resolveRates(admin, ccy, [...set], live[ccy]);

    const sources = { mono: 0, mono_avg: 0, interbank: 0, nbu: 0, none: 0 } as Record<string, number>;
    const rows = raw.map((x: any) => {
      if (x.error) return { id: x.a.id, brand: x.a.brand, error: x.error };
      const { a, acc, days, camps } = x;
      let spend = 0, uah = 0, conv = 0, uahOk = true;
      for (const d of days) {
        spend += d.spend; conv += d.conv;
        if (d.spend > 0) {
          const ri = rates[acc.currency]?.[d.day];
          if (ri) { uah += d.spend * ri.rate; sources[ri.source]++; } else { uahOk = false; sources.none++; }
        }
      }
      const status = STATUS[Number(acc.account_status)] || { label: `Статус ${acc.account_status}` };
      const active = (camps?.data || []).length;
      // ліміт витрат акаунта: скільки ще можна витратити (значення Meta в центах)
      const capLeft = Number(acc.spend_cap) > 0 ? (Number(acc.spend_cap) - Number(acc.amount_spent)) / 100 : null;
      const capOut = capLeft != null && capLeft <= 0;
      const state = status.pay || capOut ? 'pay' : status.off ? 'off' : active ? 'running' : 'stopped';
      spend = Math.round(spend * 100) / 100;
      return {
        id: a.id, brand: a.brand, name: acc.name, currency: acc.currency, spend,
        spend_uah: uahOk ? Math.round(uah * 100) / 100 : null,
        rate_avg: uahOk && spend > 0 ? r4(uah / spend) : null,
        conversations: conv,
        active_campaigns: active, state, status: capOut ? 'Вичерпано ліміт витрат' : status.label,
        cap_left: capLeft, prepay: !!acc.is_prepay_account,
      };
    });
    // середній курс USD за період (зважений на витрати) і з чого він складений
    const usd = rows.filter((r: any) => r.currency === 'USD' && r.spend_uah != null);
    const usdSpend = usd.reduce((s: number, r: any) => s + r.spend, 0), usdUah = usd.reduce((s: number, r: any) => s + r.spend_uah, 0);
    const todayUsd = rates.USD?.[today]?.rate ?? null;
    return json({
      from, to, accounts: rows, at: new Date().toISOString(),
      rate_usd: usdSpend > 0 ? r4(usdUah / usdSpend) : todayUsd,
      rate_sources: sources,
      rate_source: sources.nbu || sources.interbank || sources.mono_avg ? 'mixed' : 'mono',
    });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
