// Помічник Claude для адміністраторів: чернетки відповідей, що терміново, питання по CRM.
// Секрет: ANTHROPIC_API_KEY (console.anthropic.com). Необов'язково: ANTHROPIC_MODEL.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function claude(system: string, user: string, maxTokens = 600) {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) throw new Error('Помічник не підключений: додайте ANTHROPIC_API_KEY у Supabase → Edge Functions → Secrets');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') ?? 'claude-sonnet-5-5', max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Claude API: ' + (j.error?.message ?? r.status));
  return (j.content ?? []).map((c: any) => c.text ?? '').join('').trim();
}

async function context() {
  const [{ data: set }, { data: prods }, { data: shops }] = await Promise.all([
    admin.from('settings').select('value').eq('key', 'assistant').maybeSingle(),
    admin.from('products').select('name,sale_price,kind').eq('is_active', true).neq('kind', 'service').order('name').limit(400),
    admin.from('shops').select('name,address,work_hours'),
  ]);
  const { data: stock } = await admin.from('stock').select('product_id,qty').gt('qty', 0);
  const inStock = new Set((stock ?? []).map((s: any) => s.product_id));
  const { data: prodIds } = await admin.from('products').select('id,name').in('id', [...inStock].slice(0, 400));
  const now = new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return `${set?.value?.prompt ?? ''}

Зараз: ${now} (Київ).
Магазини: ${(shops ?? []).map((s: any) => `${s.name}${s.address ? ', ' + s.address : ''}`).join('; ')}
Прайс (ціна за штуку): ${(prods ?? []).map((p: any) => `${p.name} — ${Math.round(p.sale_price)} грн`).join('; ')}
Зараз є на складі: ${(prodIds ?? []).map((p: any) => p.name).join(', ') || 'невідомо'}`;
}

async function dialog(convId: string, limit = 30) {
  const { data: conv } = await admin.from('conversations').select('*, channels(name,brand,kind), clients(name,phone,bonus_balance,notes)').eq('id', convId).single();
  const { data: msgs } = await admin.from('messages').select('direction,text,created_at').eq('conversation_id', convId).neq('direction', 'note').order('created_at', { ascending: false }).limit(limit);
  const lines = (msgs ?? []).reverse().map((m: any) => `[${new Date(m.created_at).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}] ${m.direction === 'in' ? 'Клієнт' : 'Магазин'}: ${m.text ?? '[вкладення]'}`);
  return { conv, text: `Канал: ${conv.channels?.name} (${conv.channels?.brand ?? ''})\nКлієнт: ${conv.name ?? ''}${conv.clients ? `, у базі: ${conv.clients.name ?? ''} ${conv.clients.phone ?? ''}, бонуси ${conv.clients.bonus_balance}` : ''}\n\nПереписка:\n${lines.join('\n')}` };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    const { data: prof } = user ? await admin.from('profiles').select('active,full_name').eq('id', user.id).maybeSingle() : { data: null };
    if (!prof?.active) return json({ error: 'Немає доступу' }, 403);
    const body = await req.json();
    const ctx = await context();

    if (body.action === 'draft') {
      const d = await dialog(body.conversation_id);
      const text = await claude(ctx + '\n\nНапиши ОДНУ відповідь клієнту від імені магазину — лише текст повідомлення, без пояснень і лапок.',
        `${d.text}\n\n${body.hint ? 'Побажання адміністратора до відповіді: ' + body.hint : 'Напиши найкращу наступну відповідь.'}`, 500);
      return json({ text });
    }

    if (body.action === 'triage') {
      const { data: convs } = await admin.from('conversations').select('id,name,last_in_at,last_out_at,channels(name)').eq('needs_reply', true).neq('status', 'done').order('last_in_at', { ascending: true }).limit(25);
      if (!convs?.length) return json({ items: [], summary: 'Усі клієнти отримали відповідь 👍' });
      const parts = [];
      for (const c of convs) { const d = await dialog(c.id, 6); parts.push(`ID ${c.id}\n${d.text}`); }
      const out = await claude(ctx + '\n\nТи розбираєш вхідні, на які ще не відповіли. Поверни ЛИШЕ JSON: {"summary":"1–2 речення для адміністратора","items":[{"id":"...","needs_reply":true|false,"urgent":true|false,"reason":"до 8 слів","next":"що зробити, до 12 слів"}]} — спочатку найтерміновіші. needs_reply=false, якщо останнє повідомлення клієнта не потребує відповіді (подяка, «ок», смайлик, підтвердження, спам).',
        parts.join('\n\n---\n\n'), 1500);
      const res = JSON.parse(out.replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
      for (const it of res.items ?? []) {
        const needs = it.needs_reply !== false;
        await admin.from('conversations').update({ urgent: needs && !!it.urgent, needs_reply: needs, urgent_reason: it.reason ?? null, ai_summary: it.next ?? null }).eq('id', it.id);
      }
      return json(res);
    }

    if (body.action === 'ask') {
      let extra = '';
      if (body.conversation_id) extra = (await dialog(body.conversation_id)).text;
      // «сьогодні» — за київським часом
      const kyivDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format(new Date());
      const off = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value.replace('GMT', '') || '+02:00';
      const { data: sales } = await admin.from('sales').select('total').eq('status', 'completed').gte('created_at', `${kyivDay}T00:00:00${off}`).limit(1000);
      const { count: open } = await admin.from('conversations').select('id', { count: 'exact', head: true }).eq('needs_reply', true).neq('status', 'done');
      const { data: orders } = await admin.from('orders').select('number,due_date,due_time,status,recipient_name,address,total,paid').gte('due_date', kyivDay).not('status', 'in', '(done,cancelled)').order('due_date').limit(30);
      const answer = await claude(ctx + `\n\nТи помічник адміністратора (${prof.full_name}). Відповідай коротко, по суті, українською.
Сьогодні продажів: ${sales?.length ?? 0} на ${Math.round((sales ?? []).reduce((a: number, s: any) => a + Number(s.total), 0))} грн. Без відповіді: ${open ?? 0} розмов.
Найближчі замовлення: ${(orders ?? []).map((o: any) => `№${o.number} ${o.due_date} ${o.due_time ?? ''} ${o.recipient_name ?? ''} ${o.total} грн (сплачено ${o.paid}) ${o.status}`).join('; ') || 'немає'}`,
        `${extra ? extra + '\n\n' : ''}Питання: ${body.question}`, 800);
      return json({ text: answer });
    }

    return json({ error: 'Невідома дія' }, 400);
  } catch (e) {
    console.error('assistant error:', (e as Error).message, (e as Error).stack);
    return json({ error: (e as Error).message }, 500);
  }
});
