// Фіскалізація продажу через Checkbox (ПРРО).
// Секрети не потрібні: ключ ліцензії каси і PIN касира беруться з таблиці legal_entities (видно тільки сервісній ролі).
// Деплой: supabase functions deploy checkbox
import { createClient } from 'npm:@supabase/supabase-js@2';

const API = Deno.env.get('CHECKBOX_API') ?? 'https://api.checkbox.ua'; // тест: https://dev-api.checkbox.in.ua
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    // перевіряємо, що викликає активний співробітник
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: staff } = await userClient.rpc('is_staff');
    if (!staff) return json({ error: 'Немає доступу' }, 403);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { sale_id } = await req.json();
    const { data: sale, error } = await admin.from('sales').select('*, sale_items(*)').eq('id', sale_id).single();
    if (error || !sale) return json({ error: 'Продаж не знайдено' }, 404);
    if (sale.fiscal_id) return json({ id: sale.fiscal_id, url: sale.fiscal_url });
    if (!sale.legal_entity_id) return json({ error: 'У продажу не вказано ФОП' }, 400);
    const { data: ent } = await admin.from('legal_entities').select('*').eq('id', sale.legal_entity_id).single();
    if (!ent?.checkbox_license_key || !ent?.checkbox_pin) return json({ error: 'Для цього ФОП не вказано ключ каси і PIN касира' }, 400);

    const H: Record<string, string> = { 'Content-Type': 'application/json', 'X-Client-Name': 'FlowerCRM', 'X-Client-Version': '1.0', 'X-License-Key': ent.checkbox_license_key };
    const call = async (path: string, init: RequestInit = {}) => {
      const r = await fetch(API + path, { ...init, headers: { ...H, ...(init.headers as Record<string, string> ?? {}) } });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b?.message || b?.detail?.[0]?.msg || `Checkbox ${r.status}`);
      return b;
    };

    // 1. вхід касира
    const auth = await call('/api/v1/cashier/signinPinCode', { method: 'POST', body: JSON.stringify({ pin_code: ent.checkbox_pin }) });
    H['Authorization'] = 'Bearer ' + auth.access_token;

    // 2. зміна: відкрити, якщо закрита
    let shift = await call('/api/v1/cashier/shift').catch(() => null);
    if (!shift || shift.status !== 'OPENED') {
      await call('/api/v1/shifts', { method: 'POST', body: '{}' });
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        shift = await call('/api/v1/cashier/shift').catch(() => null);
        if (shift?.status === 'OPENED') break;
      }
      if (shift?.status !== 'OPENED') throw new Error('Не вдалося відкрити зміну');
    }

    // 3. чек
    const kop = (n: number) => Math.round(Number(n) * 100);
    const discount = kop(Number(sale.discount) + Number(sale.bonus_used));
    const body: Record<string, unknown> = {
      goods: sale.sale_items.map((i: any, n: number) => ({
        good: { code: (i.product_id || i.bouquet_id || `item${n}`).slice(0, 32), name: i.name, price: kop(i.price) },
        quantity: Math.round(Number(i.qty) * 1000),
      })),
      payments: [{ type: sale.payment_method === 'cash' ? 'CASH' : 'CASHLESS', value: kop(sale.total), label: sale.payment_method === 'cash' ? 'Готівка' : 'Картка' }],
    };
    if (discount > 0) body.discounts = [{ type: 'DISCOUNT', mode: 'VALUE', value: discount, name: 'Знижка' }];
    const rec = await call('/api/v1/receipts/sell', { method: 'POST', body: JSON.stringify(body) });
    const link = `https://check.checkbox.ua/${rec.id}`;
    await admin.from('sales').update({ fiscal_id: rec.id, fiscal_url: link }).eq('id', sale.id);
    return json({ id: rec.id, url: link });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
