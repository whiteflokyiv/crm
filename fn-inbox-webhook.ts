// Приймає повідомлення з Telegram, Viber, Instagram і Facebook та записує їх у переписки CRM.
// Фото з Telegram-групи (канал із призначенням «photos») складає в папки розділу «Фото».
// Публічна функція: у Supabase вимкніть «Verify JWT» для неї.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const ok = () => new Response('ok');

async function hmacHex(key: string, data: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function triage(convId: string) {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) return;
  const { data: msgs } = await sb.from('messages').select('direction,text,created_at').eq('conversation_id', convId).neq('direction', 'note').order('created_at', { ascending: false }).limit(8);
  if (!msgs?.length) return;
  const dialog = msgs.reverse().map((m) => `${m.direction === 'in' ? 'Клієнт' : 'Магазин'}: ${m.text ?? '[вкладення]'}`).join('\n');
  const now = new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: Deno.env.get('ANTHROPIC_TRIAGE_MODEL') ?? 'claude-haiku-5-5', max_tokens: 200,
      system: 'Ти сортуєш вхідні повідомлення квіткового магазину. Відповідай ЛИШЕ JSON: {"needs_reply":true|false,"urgent":true|false,"reason":"до 8 слів","summary":"до 15 слів"}. needs_reply=false, якщо останнє повідомлення клієнта не потребує відповіді: подяка, «ок», «добре», смайлик, реакція, підтвердження отримання, спам чи реклама. Терміново: доставка сьогодні/за кілька годин, скарга, проблема з оплатою чи замовленням, клієнт чекає і нервує, готовий оплатити зараз.',
      messages: [{ role: 'user', content: `Зараз ${now}.\n\n${dialog}` }],
    }),
  });
  if (!r.ok) return;
  const j = await r.json();
  try {
    const out = JSON.parse((j.content?.[0]?.text ?? '').replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
    const needs = out.needs_reply !== false;
    await sb.from('conversations').update({ urgent: needs && !!out.urgent, needs_reply: needs, urgent_reason: out.reason ?? null, ai_summary: out.summary ?? null }).eq('id', convId).eq('last_direction', 'in');
  } catch { /* ignore */ }
}

// ---- файли Telegram → сховище CRM ----
async function tgToStorage(token: string, fileId: string, path: string): Promise<{ url: string; path: string; bytes: number } | null> {
  try {
    const info = await (await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`)).json();
    if (!info.ok || !info.result?.file_path) return null;
    const r = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`);
    if (!r.ok) return null;
    const buf = new Uint8Array(await r.arrayBuffer());
    const ext = (info.result.file_path.split('.').pop() || 'jpg').toLowerCase();
    const full = `${path}.${/^(jpe?g|png|webp|gif)$/.test(ext) ? ext : 'jpg'}`;
    const up = await sb.storage.from('photos').upload(full, buf, { contentType: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg', upsert: true });
    if (up.error) return null;
    return { url: sb.storage.from('photos').getPublicUrl(full).data.publicUrl, path: full, bytes: buf.length };
  } catch { return null; }
}

// фото з групи → папка «Фото» (одна на групу або на тему групи)
async function groupPhoto(channel: any, token: string, m: any) {
  const sizes: any[] = m.photo ?? [];
  const doc = m.document && /^image\//.test(m.document.mime_type ?? '') ? m.document : null;
  if (!sizes.length && !doc) return;
  const big = sizes.length ? sizes[sizes.length - 1] : doc;
  const small = sizes.length ? (sizes.find((s: any) => Math.max(s.width, s.height) >= 300) ?? sizes[0]) : (doc.thumbnail ?? doc.thumb ?? null);
  const ref = `tg:${big.file_unique_id}`;
  const { data: dup } = await sb.from('photos').select('id').eq('external_ref', ref).maybeSingle();
  if (dup) return;
  const topic = m.is_topic_message && m.message_thread_id ? String(m.message_thread_id) : null;
  const fref = `tg:${m.chat.id}${topic ? ':' + topic : ''}`;
  let { data: folder } = await sb.from('photo_folders').select('id,cover_url').eq('external_ref', fref).maybeSingle();
  if (!folder) {
    const topicName = m.reply_to_message?.forum_topic_created?.name;
    const name = [m.chat.title || channel.name, topic ? (topicName || `тема ${topic}`) : null].filter(Boolean).join(' / ');
    const ins = await sb.from('photo_folders').upsert({ name, source: 'telegram', external_ref: fref }, { onConflict: 'external_ref' }).select('id,cover_url').single();
    folder = ins.data;
  }
  if (!folder) return;
  const base = `gallery/${folder.id}/tg-${big.file_unique_id}`;
  const full = await tgToStorage(token, big.file_id, base);
  if (!full) return;
  const th = small && small.file_id !== big.file_id ? await tgToStorage(token, small.file_id, base + '-t') : null;
  const by = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ');
  await sb.from('photos').insert({
    folder_id: folder.id, url: full.url, thumb_url: th?.url ?? full.url, path: full.path, thumb_path: th?.path ?? null,
    caption: (m.caption ?? '').slice(0, 500) || null, w: big.width ?? null, h: big.height ?? null, bytes: full.bytes,
    source: 'telegram', external_ref: ref, taken_at: new Date((m.date ?? Date.now() / 1000) * 1000).toISOString(),
  });
  if (!folder.cover_url) await sb.from('photo_folders').update({ cover_url: th?.url ?? full.url }).eq('id', folder.id);
  void by;
}

async function store(channel: any, token: string | null, p: { uid: string; name?: string; username?: string; text?: string; attachments?: unknown[]; extId?: string; dir?: 'in' | 'out' }) {
  let { data: conv } = await sb.from('conversations').select('id,name').eq('channel_id', channel.id).eq('external_user_id', p.uid).maybeSingle();
  if (!conv) {
    let name = p.name, username = p.username;
    if (!name && token && channel.kind === 'instagram') {
      const r = await fetch(`https://graph.instagram.com/v21.0/${p.uid}?fields=name,username&access_token=${token}`).catch(() => null);
      const j = r?.ok ? await r.json() : {};
      name = j.name || j.username; username = j.username;
    }
    if (!name && token && channel.kind === 'facebook') {
      const r = await fetch(`https://graph.facebook.com/v21.0/${p.uid}?fields=name&access_token=${token}`).catch(() => null);
      name = r?.ok ? (await r.json()).name : undefined;
    }
    const ins = await sb.from('conversations').upsert({ channel_id: channel.id, external_user_id: p.uid, name: name ?? p.uid, username }, { onConflict: 'channel_id,external_user_id' }).select('id').single();
    conv = ins.data;
  }
  if (!conv) return;
  if (p.extId) {
    const { data: dup } = await sb.from('messages').select('id').eq('conversation_id', conv.id).eq('external_id', p.extId).maybeSingle();
    if (dup) return;
  }
  await sb.from('messages').insert({ conversation_id: conv.id, direction: p.dir ?? 'in', text: p.text ?? null, attachments: p.attachments ?? [], external_id: p.extId ?? null });
  if ((p.dir ?? 'in') === 'in') await triage(conv.id).catch(() => {});
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // Підтвердження вебхука Meta (Instagram / Facebook)
  if (req.method === 'GET') {
    const tok = url.searchParams.get('hub.verify_token');
    if (url.searchParams.get('hub.mode') === 'subscribe' && tok) {
      const { data } = await sb.from('channel_secrets').select('channel_id').eq('verify_token', tok).limit(1);
      if (data?.length) return new Response(url.searchParams.get('hub.challenge') ?? '');
      return new Response('forbidden', { status: 403 });
    }
    return ok();
  }

  const raw = await req.text();
  let body: any = {};
  try { body = JSON.parse(raw); } catch { return ok(); }

  try {
    const chId = url.searchParams.get('ch');
    if (chId) {
      const { data: channel } = await sb.from('channels').select('*').eq('id', chId).maybeSingle();
      const { data: sec } = await sb.from('channel_secrets').select('*').eq('channel_id', chId).maybeSingle();
      if (!channel || !sec || !channel.active) return ok();

      if (channel.kind === 'telegram') {
        if (req.headers.get('x-telegram-bot-api-secret-token') !== sec.webhook_secret) return new Response('forbidden', { status: 403 });
        const m = body.message ?? body.business_message ?? body.channel_post;
        if (m && ['group', 'supergroup', 'channel'].includes(m.chat?.type)) {
          if (channel.purpose === 'photos') await groupPhoto(channel, sec.token, m);
        } else if (m && m.chat?.type === 'private' && channel.purpose !== 'photos') {
          let att: any[] = [];
          if (m.photo) {
            const big = m.photo.at(-1);
            const saved = await tgToStorage(sec.token, big.file_id, `inbox/${channel.id}/${big.file_unique_id}`);
            att = [saved ? { type: 'image', url: saved.url } : { type: 'photo', file_id: big.file_id }];
          } else if (m.document) att = [{ type: 'file', file_id: m.document.file_id, name: m.document.file_name }];
          else if (m.voice) att = [{ type: 'voice', file_id: m.voice.file_id }];
          const label = m.photo ? '[фото]' : m.document ? `[файл${m.document.file_name ? ': ' + m.document.file_name : ''}]` : m.voice ? '[голосове повідомлення]' : m.contact ? `Контакт: ${m.contact.phone_number}` : '[повідомлення]';
          await store(channel, sec.token, {
            uid: String(m.chat.id), name: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' '), username: m.from?.username,
            text: m.text ?? m.caption ?? label, attachments: att, extId: String(m.message_id),
          });
        }
      }

      if (channel.kind === 'viber') {
        const sig = req.headers.get('x-viber-content-signature');
        if (sec.token && sig && sig !== await hmacHex(sec.token, raw)) return new Response('forbidden', { status: 403 });
        if (body.event === 'message') {
          const m = body.message ?? {};
          await store(channel, sec.token, {
            uid: body.sender.id, name: body.sender.name, text: m.text ?? (m.type === 'picture' ? '[фото]' : `[${m.type}]`),
            attachments: m.media ? [{ type: m.type === 'picture' ? 'image' : m.type, url: m.media }] : [], extId: String(body.message_token),
          });
        }
      }
      return ok();
    }

    // Meta: Instagram / Facebook Messenger
    if (body.object === 'instagram' || body.object === 'page') {
      const appSecret = Deno.env.get('META_APP_SECRET');
      if (appSecret) {
        const sig = req.headers.get('x-hub-signature-256') ?? '';
        if (sig !== 'sha256=' + await hmacHex(appSecret, raw)) return new Response('forbidden', { status: 403 });
      }
      for (const entry of body.entry ?? []) {
        const kind = body.object === 'instagram' ? 'instagram' : 'facebook';
        const { data: channel } = await sb.from('channels').select('*').eq('kind', kind).eq('external_id', String(entry.id)).eq('active', true).maybeSingle();
        if (!channel) continue;
        const { data: sec } = await sb.from('channel_secrets').select('token').eq('channel_id', channel.id).maybeSingle();
        for (const ev of entry.messaging ?? []) {
          const m = ev.message;
          if (!m || m.is_deleted) continue;
          const att = (m.attachments ?? []).map((a: any) => ({ type: a.type, url: a.payload?.url }));
          // is_echo — відповідь, надіслана з телефона/Instagram напряму: показуємо її як нашу
          const uid = String(m.is_echo ? ev.recipient.id : ev.sender.id);
          await store(channel, sec?.token ?? null, { uid, text: m.text ?? (att.length ? `[${att[0].type}]` : '[повідомлення]'), attachments: att, extId: m.mid, dir: m.is_echo ? 'out' : 'in' });
        }
      }
    }
  } catch (e) {
    console.error(e);
  }
  return ok();
});
