// SMS-розсилка через TurboSMS.
// Секрети: supabase secrets set TURBOSMS_TOKEN=... TURBOSMS_SENDER=...  (sender — зареєстроване ім'я відправника)
// Деплой: supabase functions deploy turbosms
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: staff } = await sb.rpc('is_staff');
    if (!staff) return json({ error: 'Немає доступу' }, 403);

    const token = Deno.env.get('TURBOSMS_TOKEN'), sender = Deno.env.get('TURBOSMS_SENDER');
    if (!token || !sender) return json({ error: 'Не задано TURBOSMS_TOKEN / TURBOSMS_SENDER' }, 500);
    const { messages } = await req.json() as { messages: { phone: string; text: string }[] };
    if (!Array.isArray(messages) || messages.length > 5000) return json({ error: 'Некоректний список' }, 400);

    let sent = 0; const errors: string[] = [];
    // однакові тексти відправляємо пачками, персональні — по одному
    const groups = new Map<string, string[]>();
    for (const m of messages) { const p = m.phone.replace(/\D/g, ''); if (p.length >= 11) groups.set(m.text, [...(groups.get(m.text) ?? []), p]); }
    for (const [text, phones] of groups) {
      for (let i = 0; i < phones.length; i += 500) {
        const r = await fetch('https://api.turbosms.ua/message/send.json', {
          method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipients: phones.slice(i, i + 500), sms: { sender, text } }),
        });
        const b = await r.json().catch(() => ({}));
        if (r.ok && (b.response_code === 0 || b.response_code === 800 || b.response_code === 801)) sent += phones.slice(i, i + 500).length;
        else errors.push(b.response_status || `HTTP ${r.status}`);
      }
    }
    return json({ sent, errors });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
