// Раз на хвилину (pg_cron) забирає нові повідомлення Instagram / Facebook через Conversations API.
// Працює без App Review: потрібен токен системного користувача з доступом до сторінок і акаунтів Instagram.
// Verify JWT вимкнено; виклик перевіряється заголовком x-poll-key.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const FB = 'https://graph.facebook.com/v21.0';
const IGG = 'https://graph.instagram.com/v21.0';

async function triage(convId: string) {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) return;
  const { data: msgs } = await sb.from('messages').select('direction,text').eq('conversation_id', convId).neq('direction', 'note').order('created_at', { ascending: false }).limit(8);
  if (!msgs?.length) return;
  const dialog = msgs.reverse().map((m) => `${m.direction === 'in' ? 'Клієнт' : 'Магазин'}: ${m.text ?? '[вкладення]'}`).join('\n');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_TRIAGE_MODEL') ?? 'claude-haiku-5-5', max_tokens: 200,
      system: 'Ти сортуєш вхідні повідомлення квіткового магазину. Відповідай ЛИШЕ JSON: {"needs_reply":true|false,"urgent":true|false,"reason":"до 8 слів","summary":"до 15 слів"}. needs_reply=false, якщо останнє повідомлення клієнта не потребує відповіді: подяка, «ок», «добре», смайлик, реакція, підтвердження отримання, спам чи реклама. Терміново: доставка сьогодні/за кілька годин, скарга, проблема з оплатою чи замовленням, клієнт чекає і нервує, готовий оплатити зараз.',
      messages: [{ role: 'user', content: `Зараз ${new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' })}.\n\n${dialog}` }] }),
  });
  if (!r.ok) return;
  try {
    const j = await r.json(); const out = JSON.parse((j.content?.[0]?.text ?? '').replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
    const needs = out.needs_reply !== false;
    await sb.from('conversations').update({ urgent: needs && !!out.urgent, needs_reply: needs, urgent_reason: out.reason ?? null, ai_summary: out.summary ?? null }).eq('id', convId).eq('last_direction', 'in');
  } catch { /* ignore */ }
}

async function pollChannel(ch: any, sec: any) {
  const x = sec.extra ?? {};
  const fbMode = x.mode === 'fb';
  const base = fbMode ? `${FB}/${x.page_id}/conversations` : `${IGG}/me/conversations`;
  const token = fbMode ? x.page_token : sec.token;
  const ownId = String(fbMode ? x.ig_id : ch.external_id);
  const since = x.last_poll ? new Date(x.last_poll).getTime() - 60_000 : Date.now() - 2 * 86400_000; // перший раз — останні 2 доби
  const started = new Date().toISOString();
  const fields = 'id,updated_time,participants,messages.limit(20){id,created_time,from,to,message,attachments{image_data,file_url,video_data}}';
  const url = `${base}?platform=${ch.kind === 'facebook' ? 'messenger' : 'instagram'}&fields=${encodeURIComponent(fields)}&limit=25&access_token=${token}`;
  const r = await fetch(url);
  const j = await r.json();
  if (j.error) { await sb.from('channels').update({ last_error: j.error.message }).eq('id', ch.id); return 0; }
  let added = 0;
  for (const c of j.data ?? []) {
    if (new Date(c.updated_time).getTime() < since) continue;
    const other = (c.participants?.data ?? []).find((p: any) => String(p.id) !== ownId) ?? {};
    if (!other.id) continue;
    let { data: conv } = await sb.from('conversations').select('id').eq('channel_id', ch.id).eq('external_user_id', String(other.id)).maybeSingle();
    if (!conv) {
      const ins = await sb.from('conversations').upsert({ channel_id: ch.id, external_user_id: String(other.id), name: other.name || other.username || String(other.id), username: other.username ?? null }, { onConflict: 'channel_id,external_user_id' }).select('id').single();
      conv = ins.data;
    }
    if (!conv) continue;
    const msgs = [...(c.messages?.data ?? [])].reverse(); // від старих до нових
    let newIn = false;
    for (const m of msgs) {
      if (new Date(m.created_time).getTime() < since) continue;
      const { data: dup } = await sb.from('messages').select('id').eq('conversation_id', conv.id).eq('external_id', m.id).maybeSingle();
      if (dup) continue;
      const dir = String(m.from?.id) === ownId ? 'out' : 'in';
      const att = (m.attachments?.data ?? []).map((a: any) => ({ type: a.image_data ? 'image' : a.video_data ? 'video' : 'file', url: a.image_data?.url ?? a.video_data?.url ?? a.file_url }));
      if (dir === 'out') {
        // відповідь, щойно надіслана з CRM, уже записана — не дублюємо, лише запам'ятовуємо її номер у Meta
        const t = new Date(m.created_time).getTime();
        const { data: mine } = await sb.from('messages').select('id,text,external_id,created_at').eq('conversation_id', conv.id).eq('direction', 'out').not('sent_by', 'is', null)
          .gte('created_at', new Date(t - 180_000).toISOString()).lte('created_at', new Date(t + 180_000).toISOString());
        const same = (mine ?? []).find((x: any) => x.external_id !== m.id && ((m.message && x.text === m.message) || (!m.message && att.length && /^\[фото\]$/.test(x.text ?? ''))));
        if (same) { await sb.from('messages').update({ external_id: m.id }).eq('id', same.id); continue; }
      }
      await sb.from('messages').insert({ conversation_id: conv.id, direction: dir, text: m.message || (att.length ? `[${att[0].type}]` : '[повідомлення]'), attachments: att, external_id: m.id, created_at: m.created_time });
      added++; if (dir === 'in') newIn = true;
    }
    if (newIn) await triage(conv.id).catch(() => {});
  }
  await sb.from('channel_secrets').update({ extra: { ...x, last_poll: started } }).eq('channel_id', ch.id);
  if (ch.last_error) await sb.from('channels').update({ last_error: null }).eq('id', ch.id);
  return added;
}

Deno.serve(async (req) => {
  const { data: okKey } = await sb.rpc('check_poll_key', { k: req.headers.get('x-poll-key') ?? '' });
  if (!okKey) return new Response('forbidden', { status: 403 });
  const { data: chans } = await sb.from('channels').select('*').in('kind', ['instagram', 'facebook']).eq('active', true).not('connected_at', 'is', null);
  const res: Record<string, unknown> = {};
  for (const ch of chans ?? []) {
    const { data: sec } = await sb.from('channel_secrets').select('*').eq('channel_id', ch.id).maybeSingle();
    if (!sec?.token) continue;
    try { res[ch.name] = await pollChannel(ch, sec); } catch (e) { res[ch.name] = (e as Error).message; }
  }
  return new Response(JSON.stringify(res), { headers: { 'content-type': 'application/json' } });
});
