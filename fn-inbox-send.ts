// Надсилання відповідей у Telegram / Viber / Instagram / Facebook і підключення каналів.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

// Повідомлення Meta: текст або фото за посиланням
const metaMsg = (text: string, image?: string) => image ? { attachment: { type: 'image', payload: { url: image } } } : { text };
// Instagram і Messenger дозволяють відповідати лише 24 години після останнього повідомлення клієнта
function metaError(e: any, fallback: string): Error {
  const m = String(e?.message ?? fallback);
  if (e?.code === 10 || e?.error_subcode === 2534022 || e?.error_subcode === 2018278 || /outside (of )?(the )?allowed window|24[- ]hour/i.test(m)) {
    return new Error('Минуло понад 24 години від останнього повідомлення клієнта — Instagram не дозволяє писати першим. Напишіть йому з телефона, і розмова знову відкриється тут.');
  }
  return new Error(m);
}
async function metaPost(url: string, headers: Record<string, string>, to: string, text: string, image?: string): Promise<string | null> {
  const post = (extra: Record<string, unknown>) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ recipient: { id: to }, message: metaMsg(text, image), ...extra }) });
  let r = await post({}); let j = await r.json();
  if ((!r.ok || j.error) && (j.error?.code === 10 || j.error?.error_subcode === 2534022 || j.error?.error_subcode === 2018278)) {
    // поза 24 годинами: пробуємо позначку «людина-оператор» (до 7 днів), якщо застосунку це дозволено
    r = await post({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }); j = await r.json();
  }
  if (!r.ok || j.error) throw metaError(j.error, 'Meta error');
  return j.message_id ?? null;
}

async function sendTo(channel: any, token: string, to: string, text: string, image?: string): Promise<string | null> {
  if (channel.kind === 'telegram') {
    const r = image
      ? await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: to, photo: image, caption: text || undefined }) })
      : await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: to, text }) });
    const j = await r.json(); if (!j.ok) throw new Error(j.description || 'Telegram error'); return String(j.result.message_id);
  }
  if (channel.kind === 'viber') {
    const r = await fetch('https://chatapi.viber.com/pa/send_message', { method: 'POST', headers: { 'X-Viber-Auth-Token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ receiver: to, min_api_version: 1, sender: { name: (channel.brand || channel.name).slice(0, 28) }, ...(image ? { type: 'picture', text: text || '', media: image } : { type: 'text', text }) }) });
    const j = await r.json(); if (j.status !== 0) throw new Error(j.status_message || 'Viber error'); return String(j.message_token);
  }
  if (channel.kind === 'instagram') return metaPost('https://graph.instagram.com/v21.0/me/messages', { Authorization: `Bearer ${token}` }, to, text, image);
  if (channel.kind === 'facebook') return metaPost(`https://graph.facebook.com/v21.0/me/messages?access_token=${token}`, {}, to, text, image);
  throw new Error('Невідомий канал');
}

const sendViaPage = (pageId: string, pageToken: string, to: string, text: string, image?: string) =>
  metaPost(`https://graph.facebook.com/v21.0/${pageId}/messages?access_token=${pageToken}`, {}, to, text, image);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user: me } } = await admin.auth.getUser(jwt);
    const { data: prof } = me ? await admin.from('profiles').select('role,active').eq('id', me.id).maybeSingle() : { data: null };
    if (!prof?.active) return json({ error: 'Немає доступу' }, 403);
    const body = await req.json();

    if (body.action === 'send') {
      const text = String(body.text ?? '').trim();
      const image = typeof body.image_url === 'string' && /^https:\/\//.test(body.image_url) ? body.image_url : undefined;
      if (!text && !image) return json({ error: 'Порожнє повідомлення' }, 400);
      const att = image ? [{ type: 'image', url: image }] : [];
      const shown = text || (image ? '[фото]' : '');
      const { data: conv } = await admin.from('conversations').select('*, channels(*)').eq('id', body.conversation_id).single();
      const { data: sec } = await admin.from('channel_secrets').select('token,extra').eq('channel_id', conv.channel_id).single();
      if (!sec?.token) return json({ error: 'Канал не підключений' }, 400);
      try {
        const extId = sec.extra?.mode === 'fb'
          ? await sendViaPage(sec.extra.page_id, sec.extra.page_token, conv.external_user_id, text, image)
          : await sendTo(conv.channels, sec.token, conv.external_user_id, text, image);
        await admin.from('messages').insert({ conversation_id: conv.id, direction: 'out', text: shown, attachments: att, external_id: extId, sent_by: me!.id });
        return json({ ok: true });
      } catch (e) {
        await admin.from('messages').insert({ conversation_id: conv.id, direction: 'out', text: shown, attachments: att, status: 'error', error: (e as Error).message, sent_by: me!.id });
        return json({ error: (e as Error).message }, 502);
      }
    }

    if (body.action === 'connect') {
      if (prof.role !== 'owner') return json({ error: 'Лише власник може підключати канали' }, 403);
      const { data: channel } = await admin.from('channels').select('*').eq('id', body.channel_id).single();
      const token = String(body.token ?? '').trim();
      if (token) await admin.from('channel_secrets').upsert({ channel_id: channel.id, token }, { onConflict: 'channel_id' });
      else if (['instagram', 'facebook'].includes(channel.kind)) {
        // той самий токен системного користувача, що вже введений для іншого каналу Instagram/Facebook
        const { data: own } = await admin.from('channel_secrets').select('token').eq('channel_id', channel.id).maybeSingle();
        if (!own?.token) {
          const { data: others } = await admin.from('channels').select('id').in('kind', ['instagram', 'facebook']).neq('id', channel.id);
          const { data: src } = await admin.from('channel_secrets').select('token').in('channel_id', (others ?? []).map((o: any) => o.id)).not('token', 'is', null).limit(1);
          if (src?.[0]?.token) await admin.from('channel_secrets').upsert({ channel_id: channel.id, token: src[0].token }, { onConflict: 'channel_id' });
        }
      }
      const { data: sec } = await admin.from('channel_secrets').select('*').eq('channel_id', channel.id).single();
      if (!sec?.token) return json({ error: 'Вкажіть токен' }, 400);
      const hook = `${URL_}/functions/v1/inbox-webhook?ch=${channel.id}`;
      let info: Record<string, unknown> = {};
      if (channel.kind === 'telegram') {
        const me2 = await (await fetch(`https://api.telegram.org/bot${sec.token}/getMe`)).json();
        if (!me2.ok) throw new Error('Невірний токен бота');
        const sw = await (await fetch(`https://api.telegram.org/bot${sec.token}/setWebhook`, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ url: hook, secret_token: sec.webhook_secret, allowed_updates: ['message', 'business_message', 'channel_post'] }) })).json();
        if (!sw.ok) throw new Error(sw.description);
        info = { external_id: String(me2.result.id), username: '@' + me2.result.username };
      }
      if (channel.kind === 'viber') {
        const r = await (await fetch('https://chatapi.viber.com/pa/set_webhook', { method: 'POST', headers: { 'X-Viber-Auth-Token': sec.token, 'content-type': 'application/json' },
          body: JSON.stringify({ url: hook, event_types: ['message', 'subscribed', 'conversation_started'], send_name: true }) })).json();
        if (r.status !== 0) throw new Error(r.status_message);
        const acc = await (await fetch('https://chatapi.viber.com/pa/get_account_info', { method: 'POST', headers: { 'X-Viber-Auth-Token': sec.token }, body: '{}' })).json();
        info = { external_id: acc.id, username: acc.uri };
      }
      if (['instagram', 'facebook'].includes(channel.kind) && !sec.token.startsWith('IG')) {
        // токен системного користувача / Facebook: шукаємо сторінки і привʼязані акаунти Instagram
        const acc = await (await fetch(`https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=50&access_token=${sec.token}`)).json();
        if (acc.error) throw new Error(acc.error.message);
        const list = (acc.data ?? []).filter((p: any) => channel.kind === 'facebook' || p.instagram_business_account);
        if (!list.length) throw new Error(channel.kind === 'instagram' ? 'Токен не бачить жодної сторінки Facebook з привʼязаним Instagram. Дайте системному користувачу доступ до сторінок White Flo / Broom Room.' : 'Токен не бачить жодної сторінки Facebook');
        const pick = list.find((p: any) => p.id === body.account_id || p.instagram_business_account?.id === body.account_id);
        if (!pick) return json({ choose: list.map((p: any) => ({ id: p.id, page: p.name, ig: p.instagram_business_account?.username ?? null })) });
        const igId = pick.instagram_business_account?.id ?? null;
        await admin.from('channel_secrets').update({ extra: { mode: 'fb', page_id: pick.id, page_token: pick.access_token, ig_id: igId ?? pick.id } }).eq('channel_id', channel.id);
        await fetch(`https://graph.facebook.com/v21.0/${pick.id}/subscribed_apps?subscribed_fields=messages,message_echoes&access_token=${pick.access_token}`, { method: 'POST' }).catch(() => {});
        info = { external_id: String(igId ?? pick.id), username: igId ? '@' + pick.instagram_business_account.username : pick.name };
      } else if (channel.kind === 'instagram') {
        const r = await (await fetch(`https://graph.instagram.com/v21.0/me?fields=user_id,username&access_token=${sec.token}`)).json();
        if (r.error) throw new Error(r.error.message);
        info = { external_id: String(r.user_id), username: '@' + r.username };
        await fetch(`https://graph.instagram.com/v21.0/me/subscribed_apps?subscribed_fields=messages&access_token=${sec.token}`, { method: 'POST' }).catch(() => {});
      }
      if (channel.kind === 'facebook' && false) {
        const r = await (await fetch(`https://graph.facebook.com/v21.0/me?fields=id,name&access_token=${sec.token}`)).json();
        if (r.error) throw new Error(r.error.message);
        info = { external_id: String(r.id), username: r.name };
        await fetch(`https://graph.facebook.com/v21.0/me/subscribed_apps?subscribed_fields=messages,message_echoes&access_token=${sec.token}`, { method: 'POST' }).catch(() => {});
      }
      await admin.from('channels').update({ ...info, connected_at: new Date().toISOString(), last_error: null }).eq('id', channel.id);
      return json({ ok: true, ...info, meta_webhook: `${URL_}/functions/v1/inbox-webhook`, verify_token: sec.verify_token });
    }

    return json({ error: 'Невідома дія' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
