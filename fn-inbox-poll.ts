// Раз на хвилину (pg_cron) забирає нові повідомлення Instagram / Facebook через Conversations API.
// Працює без App Review: потрібен токен системного користувача з доступом до сторінок і акаунтів Instagram.
// Verify JWT вимкнено; виклик перевіряється заголовком x-poll-key.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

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

// Поля повідомлення. Допис, Reels чи відповідь на історію Instagram віддає окремими полями (shares, story),
// і лише якщо їх попросити. Набори йдуть від повного до найпростішого: якщо Meta не знає поля — беремо наступний.
const FIELD_SETS = [
  'id,created_time,from,to,message,is_unsupported,attachments{image_data,file_url,video_data},shares{link,name,description,type,url},story',
  'id,created_time,from,to,message,is_unsupported,attachments{image_data,file_url,video_data},shares{link},story',
  'id,created_time,from,to,message,attachments{image_data,file_url,video_data},shares{link}',
  'id,created_time,from,to,message,attachments{image_data,file_url,video_data}',
];

// вкладення повідомлення: фото/відео/файл, поширений допис або Reels, історія
function attachmentsOf(m: any): { att: any[]; label: string } {
  const media = (m.attachments?.data ?? []).map((a: any) => ({ type: a.image_data ? 'image' : a.video_data ? 'video' : 'file', url: a.image_data?.url ?? a.video_data?.url ?? a.file_url }));
  const shares = (m.shares?.data ?? []).map((s: any) => ({ type: 'share', kind: s.type ?? null, url: s.url ?? s.link ?? null, name: s.name ?? null, text: s.description ? String(s.description).slice(0, 300) : null })).filter((s: any) => s.url || s.name);
  const st = m.story?.reply_to ?? m.story?.mention ?? null;
  const story = st?.link ? [{ type: m.story?.mention ? 'story_mention' : 'story_reply', url: st.link }] : [];
  const att = [...media, ...shares, ...story];
  const label = media.length ? `[${media[0].type}]`
    : shares.length ? (/reel/i.test(shares[0].kind ?? '') ? '[Reels з Instagram]' : '[допис з Instagram]')
    : story.length ? (m.story?.mention ? '[згадка в історії]' : '[відповідь на історію]')
    : m.is_unsupported ? '[вкладення, яке Instagram не передає: відкрийте розмову в Instagram]' : '[повідомлення]';
  return { att, label };
}

// Картинку допису чи історії Instagram віддає за тимчасовим посиланням. Зберігаємо її у сховищі CRM,
// щоб у переписці було видно, на що відповів клієнт. Відео не зберігаємо (важке) — лишається посилання.
async function keepMedia(att: any[], convId: string, mid: string) {
  for (const a of att) {
    if (!/^(share|story_reply|story_mention)$/.test(a.type ?? '') || !a.url || a.media) continue;
    try {
      const r = await fetch(a.url);
      if (!r.ok) { if (r.status >= 400 && r.status < 500) a.media = 'gone'; await r.body?.cancel(); continue; }   // історія зникла (24 години) або допис видалено
      const ct = (r.headers.get('content-type') ?? '').split(';')[0];
      if (/^video\//.test(ct)) { a.media = 'video'; await r.body?.cancel(); continue; }
      if (!/^image\//.test(ct)) { await r.body?.cancel(); continue; }
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length < 200 || buf.length > 6_000_000) continue;
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(mid + a.type)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
      const path = `inbox/shared/${convId}/${hash}.${ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg'}`;
      const up = await sb.storage.from('photos').upload(path, buf, { contentType: ct, upsert: true, cacheControl: '31536000' });
      if (!up.error) { a.src = a.url; a.url = sb.storage.from('photos').getPublicUrl(path).data.publicUrl; a.media = 'image'; }
    } catch { /* лишається посилання */ }
  }
}

// Фото товарів і букетів, які поки що показуються за посиланням із Flora24, копіюємо у власне сховище CRM,
// щоб вони не зникли після відмови від Flora24. За один запуск — кілька штук, решта наступної хвилини.
async function copyFloraPhotos(deadline: number, max = 10): Promise<number> {
  let done = 0;
  for (const [table, dir] of [['products', 'products/flora'], ['bouquets', 'bouquets/flora']] as const) {
    if (done >= max || Date.now() > deadline) break;
    const { data: rows } = await sb.from(table).select('id,photo_url,photo_src').like('photo_url', 'https://%flora24.online/%').limit(80);
    const pick = [...(rows ?? [])].sort(() => Math.random() - 0.5).slice(0, max - done);
    for (const r of pick) {
      if (Date.now() > deadline) break;
      try {
        const res = await fetch(r.photo_url);
        if (res.status === 404 || res.status === 410) { await sb.from(table).update({ photo_url: null }).eq('id', r.id).eq('photo_url', r.photo_url); continue; }
        if (!res.ok) continue;
        const ct = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0];
        const buf = new Uint8Array(await res.arrayBuffer());
        if (!/^image\//.test(ct) || buf.length < 200 || buf.length > 20_000_000) continue;
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(r.photo_url)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
        const path = `${dir}/${hash}.${ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg'}`;
        const up = await sb.storage.from('photos').upload(path, buf, { contentType: ct, upsert: true, cacheControl: '31536000' });
        if (up.error) continue;
        const url = sb.storage.from('photos').getPublicUrl(path).data.publicUrl;
        await sb.from(table).update({ photo_url: url, photo_src: r.photo_src ?? r.photo_url }).eq('id', r.id).eq('photo_url', r.photo_url);
        done++;
      } catch { /* спробуємо наступного разу */ }
    }
  }
  // фото з архіву Flora24 (замовлення, картки): копіюємо в CRM, доки Flora24 ще доступна
  if (done < max && Date.now() < deadline) {
    const { data: rows } = await sb.from('flora_archive_files').select('src').is('url', null).lt('tries', 5).limit(max - done);
    for (const r of rows ?? []) {
      if (Date.now() > deadline) break;
      try {
        const res = await fetch(r.src);
        if (!res.ok) { await sb.from('flora_archive_files').update({ tries: 99, note: 'HTTP ' + res.status }).eq('src', r.src); await res.body?.cancel(); continue; }
        const ct = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0];
        const buf = new Uint8Array(await res.arrayBuffer());
        if (!/^image\//.test(ct) || buf.length < 200 || buf.length > 20_000_000) { await sb.from('flora_archive_files').update({ tries: 99, note: 'не картинка' }).eq('src', r.src); continue; }
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(r.src)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
        const path = `flora-archive/${hash}.${ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg'}`;
        const up = await sb.storage.from('photos').upload(path, buf, { contentType: ct, upsert: true, cacheControl: '31536000' });
        if (up.error) { await sb.rpc('flora_archive_file_try', { p_src: r.src }); continue; }
        await sb.from('flora_archive_files').update({ url: sb.storage.from('photos').getPublicUrl(path).data.publicUrl, bytes: buf.length }).eq('src', r.src);
        done++;
      } catch { await sb.rpc('flora_archive_file_try', { p_src: r.src }); }
    }
  }
  return done;
}

// Пуш-сповіщення: нові вхідні повідомлення клієнтів → усі пристрої співробітників, де ввімкнено пуш
async function sendPushes(): Promise<Record<string, number>> {
  const { data: st } = await sb.rpc('push_state');
  let pub = st?.pub, priv = st?.priv;
  if (!pub || !priv) {                          // перший запуск: створюємо ключі VAPID і зберігаємо в базі
    const k = webpush.generateVAPIDKeys(); pub = k.publicKey; priv = k.privateKey;
    await sb.rpc('push_state_set', { p_pub: pub, p_priv: priv, p_last: null });
    const again = await sb.rpc('push_state'); pub = again.data?.pub ?? pub; priv = again.data?.priv ?? priv;
  }
  const now = new Date();
  const floor = new Date(now.getTime() - 10 * 60_000);                  // старіше 10 хвилин — це історія, не пушимо
  let since = st?.last ? new Date(st.last) : new Date(now.getTime() - 2 * 60_000);
  if (since < floor) since = floor;
  const { data: msgs } = await sb.from('messages').select('id,conversation_id,text,attachments,created_at')
    .eq('direction', 'in').gt('created_at', since.toISOString()).order('created_at').limit(30);
  if (!msgs?.length) return {};
  const { data: subs } = await sb.from('push_subs').select('endpoint,p256dh,auth,user_id');
  const { data: profs } = await sb.from('profiles').select('id,role,active').in('id', [...new Set((subs ?? []).map((x: any) => x.user_id))]);
  const pm = new Map((profs ?? []).map((p: any) => [p.id, p]));
  const live = (subs ?? []).filter((x: any) => { const p: any = pm.get(x.user_id); return p && p.active && p.role !== 'courier'; });
  const convIds = [...new Set(msgs.map((m: any) => m.conversation_id))];
  const { data: convs } = await sb.from('conversations').select('id,name,username,channels(name)').in('id', convIds);
  const cmap = new Map((convs ?? []).map((c: any) => [c.id, c]));
  webpush.setVapidDetails('mailto:crm@whiteflo.kyiv.ua', pub, priv);
  let sent = 0, gone = 0;
  // кілька повідомлень з однієї розмови — один пуш (останнє)
  const last = new Map<string, any>(); for (const m of msgs) last.set(m.conversation_id, m);
  for (const m of last.values()) {
    const c: any = cmap.get(m.conversation_id) ?? {};
    const n = msgs.filter((x: any) => x.conversation_id === m.conversation_id).length;
    const att = (m.attachments ?? [])[0];
    const body = (m.text && !/^\[.*\]$/.test(m.text) ? m.text : att ? ({ image: '📷 Фото', video: '🎬 Відео', share: '↪ Допис з Instagram', story_reply: '↩ Відповідь на вашу історію', story_mention: '@ Згадка в історії' } as any)[att.type] ?? m.text ?? 'Нове повідомлення' : m.text || 'Нове повідомлення');
    const payload = JSON.stringify({ title: `${c.name || c.username || 'Клієнт'} · ${c.channels?.name || 'переписка'}`, body: (n > 1 ? `(${n}) ` : '') + String(body).slice(0, 180), tag: m.conversation_id, url: './#/inbox/' + m.conversation_id });
    for (const x of live) {
      try {
        await webpush.sendNotification({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }, payload, { TTL: 3600, urgency: 'high' });
        sent++; await sb.from('push_subs').update({ last_ok: new Date().toISOString(), fails: 0 }).eq('endpoint', x.endpoint);
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) { await sb.from('push_subs').delete().eq('endpoint', x.endpoint); gone++; }
        else await sb.from('push_subs').update({ fails: 1 }).eq('endpoint', x.endpoint);
      }
    }
  }
  await sb.rpc('push_state_set', { p_pub: null, p_priv: null, p_last: msgs[msgs.length - 1].created_at });
  return { push_sent: sent, push_gone: gone };
}

async function pollChannel(ch: any, sec: any) {
  const x = sec.extra ?? {};
  const fbMode = x.mode === 'fb';
  const base = fbMode ? `${FB}/${x.page_id}/conversations` : `${IGG}/me/conversations`;
  const token = fbMode ? x.page_token : sec.token;
  const ownId = String(fbMode ? x.ig_id : ch.external_id);
  const since = x.last_poll ? new Date(x.last_poll).getTime() - 60_000 : Date.now() - 2 * 86400_000; // перший раз — останні 2 доби
  const started = new Date().toISOString();
  let fi = Math.min(Math.max(Number(x.fields_i) || 0, 0), FIELD_SETS.length - 1);
  let j: any = {};
  for (; fi < FIELD_SETS.length; fi++) {
    const fields = `id,updated_time,participants,messages.limit(20){${FIELD_SETS[fi]}}`;
    const url = `${base}?platform=${ch.kind === 'facebook' ? 'messenger' : 'instagram'}&fields=${encodeURIComponent(fields)}&limit=25&access_token=${token}`;
    j = await (await fetch(url)).json();
    // (#100) — Meta не знає якогось поля: пробуємо простіший набір і запам'ятовуємо, який спрацював
    if (j.error && Number(j.error.code) === 100 && fi < FIELD_SETS.length - 1) continue;
    break;
  }
  if (j.error) { await sb.from('channels').update({ last_error: j.error.message }).eq('id', ch.id); return 0; }
  x.fields_i = fi;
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
      const { att, label } = attachmentsOf(m);
      const { data: dup } = await sb.from('messages').select('id,text,attachments').eq('conversation_id', conv.id).eq('external_id', m.id).maybeSingle();
      if (dup) {
        // раніше збережене без допису чи історії (або без збереженої картинки) — доповнюємо
        const old: any[] = dup.attachments ?? [];
        const needMedia = old.some((a) => /^(share|story_reply|story_mention)$/.test(a.type ?? '') && !a.media);
        if (att.length && (!old.length || needMedia)) {
          await keepMedia(att, conv.id, m.id);
          await sb.from('messages').update({ attachments: att, text: m.message || (/^\[.*\]$/.test(dup.text ?? '') ? label : dup.text) }).eq('id', dup.id);
        }
        continue;
      }
      const dir = String(m.from?.id) === ownId ? 'out' : 'in';
      if (dir === 'out') {
        // відповідь, щойно надіслана з CRM, уже записана — не дублюємо, лише запам'ятовуємо її номер у Meta
        const t = new Date(m.created_time).getTime();
        const { data: mine } = await sb.from('messages').select('id,text,external_id,created_at').eq('conversation_id', conv.id).eq('direction', 'out').not('sent_by', 'is', null)
          .gte('created_at', new Date(t - 180_000).toISOString()).lte('created_at', new Date(t + 180_000).toISOString());
        const same = (mine ?? []).find((x: any) => x.external_id !== m.id && ((m.message && x.text === m.message) || (!m.message && att.length && /^\[фото\]$/.test(x.text ?? ''))));
        if (same) { await sb.from('messages').update({ external_id: m.id }).eq('id', same.id); continue; }
      }
      await keepMedia(att, conv.id, m.id);
      await sb.from('messages').insert({ conversation_id: conv.id, direction: dir, text: m.message || label, attachments: att, external_id: m.id, created_at: m.created_time });
      added++; if (dir === 'in') newIn = true;
    }
    if (newIn) await triage(conv.id).catch(() => {});
  }
  await sb.from('channel_secrets').update({ extra: { ...x, last_poll: started } }).eq('channel_id', ch.id);
  if (ch.last_error) await sb.from('channels').update({ last_error: null }).eq('id', ch.id);
  return added;
}

// ---- імпорт фото з вивантаження Telegram (Telegram Desktop → ChatExport) ----
// POST {op:'photo', chat, topic, topicName, chatName, msg, date, caption, w, h, big, thumb} (base64 JPEG), заголовок x-import-key
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function importPhoto(p: any) {
  const fref = `tg:${p.chat}${p.topic ? ':' + p.topic : ''}`;
  const ref = `tgx:${p.chat}:${p.msg}`;
  const { data: dup } = await sb.from('photos').select('id').eq('external_ref', ref).maybeSingle();
  if (dup) return { skip: 'have' };
  let { data: folder } = await sb.from('photo_folders').select('id,cover_url').eq('external_ref', fref).maybeSingle();
  if (!folder) {
    const name = [p.chatName, p.topic ? (p.topicName || `тема ${p.topic}`) : null].filter(Boolean).join(' / ');
    const ins = await sb.from('photo_folders').upsert({ name, source: 'telegram', external_ref: fref }, { onConflict: 'external_ref' }).select('id,cover_url').single();
    if (ins.error) throw new Error(ins.error.message);
    folder = ins.data;
  }
  const taken = new Date(p.date * 1000).toISOString();
  const { data: same } = await sb.from('photos').select('id').eq('folder_id', folder!.id).eq('source', 'telegram').eq('taken_at', taken).like('external_ref', 'tg:%').limit(1);
  if (same?.length) return { skip: 'bot' };
  const base = `gallery/${folder!.id}/tgx-${p.msg}`;
  const a = await sb.storage.from('photos').upload(base + '.jpg', b64(p.big), { contentType: 'image/jpeg', upsert: true });
  if (a.error) throw new Error(a.error.message);
  const b = await sb.storage.from('photos').upload(base + '-t.jpg', b64(p.thumb), { contentType: 'image/jpeg', upsert: true });
  if (b.error) throw new Error(b.error.message);
  const pub = (x: string) => sb.storage.from('photos').getPublicUrl(x).data.publicUrl;
  const big = b64(p.big).length;
  const ins = await sb.from('photos').insert({
    folder_id: folder!.id, url: pub(base + '.jpg'), thumb_url: pub(base + '-t.jpg'), path: base + '.jpg', thumb_path: base + '-t.jpg',
    caption: (p.caption ?? '').slice(0, 500) || null, w: p.w, h: p.h, bytes: big, source: 'telegram', external_ref: ref, taken_at: taken,
  });
  if (ins.error && !/duplicate/i.test(ins.error.message)) throw new Error(ins.error.message);
  if (!folder!.cover_url) await sb.from('photo_folders').update({ cover_url: pub(base + '-t.jpg') }).eq('id', folder!.id);
  return { ok: 1 };
}

Deno.serve(async (req) => {
  const ik = req.headers.get('x-import-key');
  if (ik) {
    const { data: okI } = await sb.rpc('check_import_key', { k: ik });
    if (!okI) return new Response('forbidden', { status: 403 });
    try {
      const p = await req.json();
      if (p.op === 'stats') {
        const { data } = await sb.rpc('import_stats');
        return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify(await importPhoto(p)), { headers: { 'content-type': 'application/json' } });
    } catch (e) { return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: { 'content-type': 'application/json' } }); }
  }
  const { data: okKey } = await sb.rpc('check_poll_key', { k: req.headers.get('x-poll-key') ?? '' });
  if (!okKey) return new Response('forbidden', { status: 403 });
  const { data: chans } = await sb.from('channels').select('*').in('kind', ['instagram', 'facebook']).eq('active', true).not('connected_at', 'is', null);
  const res: Record<string, unknown> = {};
  const t0 = Date.now();
  for (const ch of chans ?? []) {
    const { data: sec } = await sb.from('channel_secrets').select('*').eq('channel_id', ch.id).maybeSingle();
    if (!sec?.token) continue;
    try { res[ch.name] = await pollChannel(ch, sec); } catch (e) { res[ch.name] = (e as Error).message; }
  }
  try { Object.assign(res, await sendPushes()); } catch (e) { res['push_error'] = (e as Error).message; }
  try { const n = await copyFloraPhotos(t0 + 30_000, 20); if (n) res['photos_copied'] = n; } catch (e) { res['photos_error'] = (e as Error).message; }
  return new Response(JSON.stringify(res), { headers: { 'content-type': 'application/json' } });
});
