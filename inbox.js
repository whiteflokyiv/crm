/* ===== Переписки, сповіщення, помічник Claude, оплата за посиланням ===== */
'use strict';
/* виклик серверних функцій з нормальним текстом помилки */
async function fn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.error || j.message || msg; } catch { try { msg = (await error.context.text()) || msg; } catch {} }
    return { error: msg };
  }
  if (data?.error) return { error: data.error };
  return { data };
}
// іконки каналів — нейтральні, без логотипів
const KIND_ICON = { instagram: 'aperture', telegram: 'send', viber: 'phone-call', facebook: 'message-circle', whatsapp: 'message-circle-more' };
const KIND_NAME = { instagram: 'Instagram', telegram: 'Telegram', viber: 'Viber', facebook: 'Facebook', whatsapp: 'WhatsApp' };
const kindIc = (k, cls) => ic(KIND_ICON[k] || 'message-circle', cls);
/* Колір каналу: по ньому одразу видно, звідки пишуть. Telegram синій, Viber фіолетовий, WhatsApp зелений,
   кожен акаунт Instagram має свій колір (власник змінює його в Налаштуваннях → Переписки і помічник). */
const CH_PRESETS = [['#1787D9', 'синій'], ['#7556E8', 'фіолетовий'], ['#17994A', 'зелений'], ['#E0A106', 'золотий'], ['#E85D14', 'помаранчевий'],
  ['#D93D7A', 'рожевий'], ['#0B9494', 'бірюзовий'], ['#D12F37', 'червоний'], ['#3F51C9', 'індиго'], ['#5B5263', 'графіт']];
const KIND_COLOR = { telegram: '#1787D9', viber: '#7556E8', whatsapp: '#17994A', facebook: '#3F51C9', instagram: '#E85D14' };
const IG_COLORS = ['#E0A106', '#E85D14', '#D93D7A', '#0B9494'];
const chColor = ch => /^#[0-9a-f]{6}$/i.test(ch?.color || '') ? ch.color : KIND_COLOR[ch?.kind] || '#8C7F93';
const _rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const _mix = (h, to, k) => { const a = _rgb(h), b = _rgb(to); return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join(''); };
const _lum = h => { const [r, g, b] = _rgb(h).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
// змінні для CSS: --ch колір, --ch-ink текст на ньому, --ch-soft світлий фон, --ch-deep темний текст на світлому
const chVars = ch => { const c = chColor(ch), l = _lum(c), dark = document.documentElement.dataset.theme === 'dark';
  return `--ch:${c};--ch-ink:${l > .36 ? '#2B1D05' : '#fff'};--ch-soft:${dark ? _mix(c, '#211925', .8) : _mix(c, '#ffffff', .87)};--ch-deep:${dark ? _mix(c, '#ffffff', l > .36 ? .25 : .5) : _mix(c, '#1b1020', l > .36 ? .52 : l > .22 ? .38 : .22)}`; };
const chTag = ch => ch?.name || ch?.kind ? `<span class="chtag" style="${chVars(ch)}" title="${esc(ch.name || '')}"><span>${esc(ch.name || KIND_NAME[ch.kind] || '')}</span></span>` : '';
// коротка назва для кнопки фільтра: «Instagram White Flo» → «White Flo», якщо так не виходить двох однакових
const chShort = (c, all) => { const cut = x => (x.name || '').replace(new RegExp('^' + (KIND_NAME[x.kind] || '') + '\\s+', 'i'), '') || x.name || ''; const s = cut(c); return all.filter(x => cut(x) === s).length > 1 ? c.name : s; };
const avatar = c => `<span class="av" style="${chVars(c.channels)}">${esc(((c.name || c.username || '?').replace(/^@/, '')[0] || '?').toUpperCase())}${kindIc(c.channels?.kind)}</span>`;
const IB = { conv: null, filter: 'all', channel: '', search: '', list: [], msgs: [], more: false, channels: [], side: 'assistant', aiLog: [] };

/* ---------- короткі посилання на оплату (як на сторінці оплати) ---------- */
const CP1251 = { 'Ё': 0xA8, 'ё': 0xB8, 'Є': 0xAA, 'є': 0xBA, 'І': 0xB2, 'і': 0xB3, 'Ї': 0xAF, 'ї': 0xBF, 'Ґ': 0xA5, 'ґ': 0xB4, '’': 0x92, 'ʼ': 0x92, "'": 0x27, '‘': 0x91, '«': 0xAB, '»': 0xBB, '№': 0xB9, '–': 0x96, '—': 0x97, '“': 0x93, '”': 0x94 };
function cp1251(str) {
  const out = [];
  for (const ch of str) { const c = ch.codePointAt(0); if (c < 0x80) out.push(c); else if (c >= 0x410 && c <= 0x44F) out.push(c - 0x410 + 0xC0); else if (CP1251[ch] !== undefined) out.push(CP1251[ch]); else out.push(0x3F); }
  return out;
}
function nbuLink(ent, amount, purpose) {
  const sum = Number.isInteger(amount) ? String(amount) : r2(amount).toFixed(2);
  const lines = ['BCD', '002', '2', 'UCT', '', ent.name.slice(0, 70), (ent.iban || '').replace(/\s/g, ''), 'UAH' + sum, ent.tax_id || '', '', '', purpose.slice(0, 140), ''];
  return 'https://bank.gov.ua/qr/' + btoa(String.fromCharCode(...cp1251(lines.join('\n')))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function payLinks(ent, site, amount, order) {
  const purpose = (S.settings.company?.payment_purpose || 'Оплата за квіткову продукцію') + (order ? ' №' + order : '');
  const nbu = nbuLink(ent, amount, purpose);
  const short = site && ent.pay_code ? `${site.site}?${ent.pay_code}${r2(amount)}${order ? '-' + encodeURIComponent(order) : ''}` : '';
  return { purpose, nbu, link: short || nbu };
}
window.ibanLink = (ent, amount, purpose) => nbuLink(ent, amount, purpose || S.settings.company?.payment_purpose || 'Оплата за квіткову продукцію');

function payPanel(root, { amount = '', order = '', onInsert } = {}) {
  const sites = S.settings.payment_sites || [];
  const ents = S.entities.filter(e => e.iban);
  if (!ents.length) { root.innerHTML = `<div class="empty">${ic('landmark')}Немає ФОП з IBAN. Власник додає їх у Налаштуваннях.</div>`; return; }
  const st = { site: sites[0], ent: ents.find(e => e.is_default) || ents[0] };
  root.innerHTML = `
    ${sites.length ? `<div class="small muted" style="margin-bottom:5px">Магазин</div><div class="chips" data-k="site">${sites.map((s, i) => `<button data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(s.label)}</button>`).join('')}</div>` : ''}
    <div class="small muted" style="margin:10px 0 5px">ФОП-отримувач</div><div class="chips" data-k="ent">${ents.map(e => `<button data-id="${e.id}" class="${e === st.ent ? 'on' : ''}">${esc(e.name.replace(/^ФОП (\S+) (\S)\S* (\S)\S*$/, 'ФОП $1 $2.$3.'))}</button>`).join('')}</div>
    <div class="form" style="margin-top:10px;grid-template-columns:1fr 1fr"><label class="f">Сума, ₴<input data-f="a" type="number" step="0.01" inputmode="decimal" value="${esc(amount)}"></label><label class="f">№ замовлення<input data-f="o" value="${esc(order)}"></label></div>
    <div class="qr" data-f="qr"></div><div class="small muted" data-f="pp" style="text-align:center"></div>
    <div class="row" style="margin-top:8px"><input data-f="l" class="sp" readonly placeholder="Введіть суму" aria-label="Посилання"></div>
    <div class="row" style="margin-top:8px"><button class="p" data-b="copy">${ic('copy', 'sm')} Посилання</button><button data-b="msg">${ic('copy', 'sm')} Повідомлення</button>${onInsert ? `<button data-b="ins">${ic('corner-down-left', 'sm')} У чат</button>` : ''}</div>`;
  const $f = k => $(`[data-f="${k}"]`, root);
  let text = '';
  const upd = () => {
    const a = num($f('a').value); const o = $f('o').value.trim();
    $f('qr').innerHTML = ''; $f('l').value = ''; text = '';
    if (!(a > 0) || !st.ent) { $f('pp').textContent = 'Введіть суму — з’явиться QR-код і посилання'; return; }
    const L = payLinks(st.ent, st.site, a, o);
    $f('l').value = L.link; $f('pp').textContent = `${money(a)} → ${st.ent.name}. ${L.purpose}`;
    if (window.QRCode) new QRCode($f('qr'), { text: L.nbu, width: 170, height: 170 });
    text = `Посилання на оплату ${money(a)}${o ? ` (замовлення №${o})` : ''} 💳\n${L.link}\n\nОтримувач: ${st.ent.name}\nIBAN: ${st.ent.iban}\nПризначення: ${L.purpose}\nПісля оплати надішліть, будь ласка, квитанцію 🌷`;
  };
  $$('[data-k="site"] button', root).forEach(b => b.onclick = () => { st.site = sites[+b.dataset.i]; $$('[data-k="site"] button', root).forEach(x => x.classList.toggle('on', x === b)); upd(); });
  $$('[data-k="ent"] button', root).forEach(b => b.onclick = () => { st.ent = ents.find(e => e.id === b.dataset.id); $$('[data-k="ent"] button', root).forEach(x => x.classList.toggle('on', x === b)); upd(); });
  $f('a').oninput = upd; $f('o').oninput = upd;
  $('[data-b="copy"]', root).onclick = () => $f('l').value ? copy($f('l').value) : toast('Спочатку введіть суму', 'err');
  $('[data-b="msg"]', root).onclick = () => text ? copy(text) : toast('Спочатку введіть суму', 'err');
  if (onInsert) $('[data-b="ins"]', root).onclick = () => text ? onInsert(text) : toast('Спочатку введіть суму', 'err');
  upd();
}
// вікно оплати в касі та замовленнях
window.showIbanModal = (entityId, amount, purpose) => {
  const m = modal('Оплата за посиланням', '<div id="pp-root"></div>');
  const order = (String(purpose || '').match(/№\s*(\S+)/) || [])[1] || '';
  payPanel($('#pp-root', m.el), { amount: amount ? r2(amount) : '', order });
};

/* ---------- звук сповіщень: кожен обирає свій звук і гучність на своєму пристрої ---------- */
// Звуки синтезуються в браузері (файли не потрібні). Нота: [частота Гц, початок с, тривалість с, до якої частоти «з'їжджає»].
const TONES = {
  chime:    { name: 'Дзвіночок', notes: [[784, 0, .5], [1046.5, .15, .5]], parts: [[1, 1], [2, .16]] },
  dingdong: { name: 'Дін-дон', notes: [[659.25, 0, .7], [523.25, .32, .9]], parts: [[1, 1], [2, .2], [3, .08]] },
  trio:     { name: 'Три ноти', notes: [[523.25, 0, .3], [659.25, .13, .3], [783.99, .26, .5]], parts: [[1, 1], [2, .12]] },
  harp:     { name: 'Арфа', type: 'triangle', peak: .7, notes: [[392, 0, .5], [523.25, .08, .5], [659.25, .16, .5], [783.99, .24, .7]] },
  marimba:  { name: 'Маримба', attack: .004, notes: [[523.25, 0, .22], [783.99, .11, .22], [1046.5, .22, .35]], parts: [[1, 1], [4, .25]] },
  crystal:  { name: 'Кришталь', peak: .6, notes: [[1567.98, 0, .9], [2093, .09, .9]], parts: [[1, 1], [2.76, .3], [5.4, .12]] },
  drop:     { name: 'Крапля', notes: [[1318, 0, .16, 660], [1760, .12, .22, 880]] },
  bird:     { name: 'Пташка', peak: .5, notes: [[2000, 0, .09, 2600], [2300, .12, .09, 3000], [2000, .24, .12, 2700]] },
  soft:     { name: 'М’який', attack: .08, peak: .7, notes: [[440, 0, .9], [554.37, .25, .9]] },
  pip:      { name: 'Піп', notes: [[1000, 0, .14]] },
  pip2:     { name: 'Два піпи', notes: [[1000, 0, .11], [1000, .17, .11]] },
  knock:    { name: 'Стук', type: 'triangle', attack: .002, peak: .9, notes: [[220, 0, .09, 110], [220, .16, .09, 110]] },
  coin:     { name: 'Монетка', type: 'square', peak: .22, notes: [[987.77, 0, .09], [1318.51, .08, .45]] },
  alert:    { name: 'Сигнал (гучний)', type: 'square', peak: .32, notes: [[880, 0, .16], [1174.66, .18, .16], [880, .36, .16], [1174.66, .54, .22]] },
};
const Sound = {
  key: 'crm_sound', ctx: null, last: 0,
  get cfg() { let c = {}; try { c = JSON.parse(localStorage.getItem(this.key) || '{}') || {}; } catch {} return { on: c.on !== false, vol: Number.isFinite(c.vol) ? Math.max(0, Math.min(100, c.vol)) : 70, tone: TONES[c.tone] ? c.tone : 'chime' }; },
  save(patch) { const c = { ...this.cfg, ...patch }; try { localStorage.setItem(this.key, JSON.stringify(c)); } catch {} return c; },
  get muted() { const c = this.cfg; return !c.on || !c.vol; },
  // браузер дозволяє звук лише після першого дотику або натискання клавіші на сторінці
  unlock() { try { if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; this.ctx = new AC(); } if (this.ctx.state === 'suspended') this.ctx.resume(); } catch {} },
  ring(a, tone, vol) {
    const out = a.createGain(); out.gain.value = vol; out.connect(a.destination);
    const t0 = a.currentTime + .03, peak = tone.peak || .8, atk = tone.attack || .012; let end = 0;
    for (const [f, dt, dur, to] of tone.notes) {
      const g = a.createGain(); g.connect(out);
      g.gain.setValueAtTime(.0001, t0 + dt); g.gain.exponentialRampToValueAtTime(peak, t0 + dt + atk); g.gain.exponentialRampToValueAtTime(.0001, t0 + dt + dur);
      for (const [mul, k] of tone.parts || [[1, 1]]) {
        const o = a.createOscillator(), og = a.createGain(); o.type = tone.type || 'sine';
        o.frequency.setValueAtTime(f * mul, t0 + dt); if (to) o.frequency.exponentialRampToValueAtTime(to * mul, t0 + dt + dur * .8);
        og.gain.value = k; o.connect(og); og.connect(g); o.start(t0 + dt); o.stop(t0 + dt + dur + .05);
      }
      end = Math.max(end, dt + dur);
    }
    setTimeout(() => { try { out.disconnect(); } catch {} }, (end + .6) * 1000);
  },
  // force — перевірка з налаштувань: грає навіть якщо щойно грало; toneKey — послухати інший звук
  play(force, toneKey) {
    const c = this.cfg; if (!force && this.muted) return;
    const now = Date.now(); if (!force && now - this.last < 1500) return; this.last = now;
    try {
      this.unlock(); const a = this.ctx; if (!a) return;
      const go = () => this.ring(a, TONES[toneKey] || TONES[c.tone], Math.pow(Math.max(c.vol, force ? 5 : 0) / 100, 1.6));
      // поки на сторінці нічого не натискали, браузер звук не пускає: тоді мовчимо, а не граємо із запізненням
      if (a.state === 'running') go(); else if (force) a.resume().then(go).catch(() => {});
    } catch {}
  },
};
document.addEventListener('pointerdown', () => Sound.unlock(), { capture: true, passive: true });
document.addEventListener('keydown', () => Sound.unlock(), { capture: true });

/* ---------- глобальні сповіщення ---------- */
// Пуш на цей пристрій (Web Push). На iPhone працює лише з CRM, встановленої на екран «Додому» (iOS 16.4+).
const Push = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  ios: () => /iPhone|iPad|iPod/.test(navigator.userAgent),
  standalone: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  b64: s => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); },
  async sub() { if (!this.supported()) return null; const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; },
  async state() {
    if (!this.supported()) return this.ios() && !this.standalone() ? 'install' : 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return (await this.sub()) && Notification.permission === 'granted' ? 'on' : 'off';
  },
  async save(s) { const j = s.toJSON(); await q(sb.rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent })); },
  async enable() {                         // викликати лише з натискання кнопки
    const perm = await Notification.requestPermission(); if (perm !== 'granted') return perm;
    const reg = await navigator.serviceWorker.ready;
    const key = await q(sb.rpc('push_public_key'));
    if (!key) throw new Error('Сервер ще не створив ключ для пушів — спробуйте за хвилину');
    let s = await reg.pushManager.getSubscription();
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: this.b64(key) });
    await this.save(s); return 'on';
  },
  async disable() { const s = await this.sub(); if (s) { await sb.from('push_subs').delete().eq('endpoint', s.endpoint); await s.unsubscribe(); } },
  async refresh() { try { if (Notification.permission === 'granted') { const s = await this.sub(); if (s) await this.save(s); } } catch (e) { /* немає мережі */ } },
};
window.Push = Push;

const Notify = {
  unanswered: 0, urgent: 0, fresh: 0, started: false,
  async refresh() {
    if (!S.profile || S.profile.role === 'courier') return;
    const mins = num(S.settings.assistant?.urgent_minutes) || 10;
    const { data } = await sb.from('conversations').select('id,urgent,last_in_at').eq('needs_reply', true).neq('status', 'done').limit(500);
    if (!data) return;
    const lim = Date.now() - mins * 60000;
    this.unanswered = data.length;
    this.urgent = data.filter(c => c.urgent || (c.last_in_at && new Date(c.last_in_at).getTime() < lim)).length;
    const { count } = await sb.from('conversations').select('id', { count: 'exact', head: true }).gt('unread', 0).neq('status', 'done');
    this.fresh = count || 0;
    this.paint();
  },
  paint() {
    $$('.side nav a[href="#/inbox"], .bottom a[href="#/inbox"]').forEach(a => {
      let b = $('.nbadge', a); if (!b) { b = document.createElement('b'); b.className = 'nbadge'; a.appendChild(b); }
      b.textContent = this.unanswered || ''; b.classList.toggle('urg', this.urgent > 0); b.style.display = this.unanswered ? '' : 'none';
    });
    let bar = $('#urgbar');
    const show = this.urgent > 0 && !location.hash.startsWith('#/inbox');
    if (show && $('#page')) {
      if (!bar) { bar = document.createElement('a'); bar.id = 'urgbar'; bar.href = '#/inbox'; bar.onclick = () => { IB.filter = 'urgent'; }; $('#page').before(bar); }
      bar.innerHTML = `${ic('flame')}<span>${this.urgent} ${this.urgent === 1 ? 'клієнт чекає' : this.urgent < 5 ? 'клієнти чекають' : 'клієнтів чекають'} відповіді — відкрити переписки</span>`;
    } else if (bar) bar.remove();
    for (const [k, n] of [['new', this.fresh], ['wait', this.unanswered], ['urgent', this.urgent]]) { const b = $(`.ib-filter button[data-f="${k}"] .cnt`); if (b) { b.textContent = n || ''; b.style.display = n ? '' : 'none'; } }
  },
  start() {
    if (this.started || !S.profile || S.profile.role === 'courier') return;
    this.started = true; Push.refresh();
    sb.channel('inbox-global').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'direction=eq.in' }, async p => {
      const m = p.new;
      if (Date.now() - new Date(m.created_at) > 10 * 60000) { this.refresh(); return; }   // історія, а не нове повідомлення
      const { data: c } = await sb.from('conversations').select('name,channels(name,kind,color)').eq('id', m.conversation_id).maybeSingle();
      const title = `${c?.name || 'Клієнт'} (${c?.channels?.name || 'переписка'})`;
      if (!(location.hash.startsWith('#/inbox') && IB.conv?.id === m.conversation_id && !document.hidden)) {
        Sound.play(); toast(`${title}: ${(m.text || '').slice(0, 80)}`);
        if (window.Notification && Notification.permission === 'granted' && document.hidden && !(await Push.sub())) {
          const n = new Notification(title, { body: m.text || 'Нове повідомлення', tag: m.conversation_id });
          n.onclick = () => { window.focus(); location.hash = '#/inbox/' + m.conversation_id; };
        }
      }
      if (location.hash.startsWith('#/inbox')) PAGES.inbox.onIncoming(m);
      this.refresh();
    }).subscribe();
    this.refresh(); setInterval(() => this.refresh(), 60000);
  },
};

/* ---------- сторінка «Переписки» ---------- */
PAGES.inbox = {
  async render(el, id) {
    IB.channels = (await q(sb.from('channels').select('*').order('name'))).filter(c => c.purpose !== 'photos');
    el.innerHTML = `<div class="page-head"><h1>Переписки</h1>
        <button id="ibnb" aria-haspopup="dialog" aria-expanded="false" onclick="PAGES.inbox.notifyBox(this)">${ic(Sound.muted ? 'bell-off' : 'bell', 'sm')} <span>${Sound.muted ? 'Звук вимкнено' : 'Сповіщення'}</span></button>
        <button onclick="PAGES.inbox.toggleSide()">${ic('sparkles', 'sm')} Помічник, оплата, фото</button></div>
      ${IB.channels.length ? '' : `<div class="note" style="margin-bottom:12px">Канали ще не підключені. ${isOwner() ? '<a href="#/settings" onclick="PAGES.settings.tab=\'channels\'">Підключити Instagram, Telegram, Viber</a>' : 'Попросіть власника підключити їх у Налаштуваннях.'}</div>`}
      <div class="inbox">
        <div class="ib-list card"><input id="ibs" type="search" placeholder="Пошук: ім'я або текст…" value="${esc(IB.search)}">
          <div class="chips ib-filter">${[['all', 'Усі'], ['new', 'Непрочитані'], ['wait', 'Чекають відповіді'], ['urgent', 'Термінові'], ['done', 'Завершені']].map(([k, v]) => `<button class="${IB.filter === k ? 'on' : ''}" data-f="${k}">${v}${k === 'new' || k === 'wait' || k === 'urgent' ? `<b class="cnt ${k === 'urgent' ? 'urg' : k === 'new' ? 'new' : ''}" style="display:none"></b>` : ''}</button>`).join('')}</div>
          ${IB.channels.length > 1 ? `<div class="chips ib-chf" role="group" aria-label="Канал"><button class="${IB.channel ? '' : 'on'}" data-c="">Усі канали</button>${IB.channels.map(c => `<button class="${IB.channel === c.id ? 'on' : ''}" data-c="${c.id}" style="${chVars(c)}" title="${esc(c.name)}"><i class="chdot"></i><span>${esc(chShort(c, IB.channels))}</span></button>`).join('')}</div>` : ''}
          <div id="ibl"></div></div>
        <div class="ib-chat card" id="ibchat"><div class="empty">${ic('messages-square')}Оберіть розмову зліва</div></div>
        <div class="ib-side card" id="ibside"></div>
      </div>`;
    $('#ibs', el).oninput = e => { IB.search = e.target.value; this.drawList(); };
    $$('.ib-chf button', el).forEach(b => b.onclick = () => { IB.channel = b.dataset.c; $$('.ib-chf button', el).forEach(x => x.classList.toggle('on', x === b)); this.loadList(); });
    $$('.ib-filter button', el).forEach(b => b.onclick = () => { IB.filter = b.dataset.f; $$('.ib-filter button', el).forEach(x => x.classList.toggle('on', x === b)); this.loadList(); });
    Notify.paint();
    this.drawSide();
    await this.loadList();
    if (id) this.open(id); else if (IB.conv && innerWidth > 860 && IB.list.find(c => c.id === IB.conv.id)) this.open(IB.conv.id); else IB.conv = null;
    if (!this._sub) {
      this._sub = sb.channel('inbox-page').on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => { if (location.hash.startsWith('#/inbox')) { clearTimeout(this._t); this._t = setTimeout(() => this.loadList(), 400); } }).subscribe();
    }
  },
  async loadList() {
    let r = sb.from('conversations').select('*, channels(id,name,kind,brand,color), clients(name,phone)').order('last_message_at', { ascending: false, nullsFirst: false }).limit(300);
    if (IB.channel) r = r.eq('channel_id', IB.channel);
    if (IB.filter === 'done') r = r.eq('status', 'done'); else r = r.neq('status', 'done');
    if (IB.filter === 'wait' || IB.filter === 'urgent') r = r.eq('needs_reply', true);
    if (IB.filter === 'new') r = r.gt('unread', 0);
    IB.list = await q(r);
    this.drawList();
  },
  isUrgent(c) { const mins = num(S.settings.assistant?.urgent_minutes) || 10; return c.needs_reply && c.status !== 'done' && (c.urgent || (c.last_in_at && Date.now() - new Date(c.last_in_at) > mins * 60000)); },
  drawList() {
    if (!$('#ibl')) return;
    const s = IB.search.toLowerCase();
    let list = IB.list.filter(c => !s || (c.name || '').toLowerCase().includes(s) || (c.username || '').toLowerCase().includes(s) || (c.last_message_text || '').toLowerCase().includes(s));
    if (IB.filter === 'urgent') list = list.filter(c => this.isUrgent(c));
    $('#ibl').innerHTML = list.map(c => { const urg = this.isUrgent(c), un = c.unread > 0; return `<div class="ib-item ${IB.conv?.id === c.id ? 'on' : ''} ${urg ? 'urg' : ''} ${c.needs_reply ? 'wait' : ''} ${un ? 'unread' : ''}" style="${chVars(c.channels)}" onclick="PAGES.inbox.open('${c.id}')">
        ${avatar(c)}<div class="bd">
        <div class="row" style="flex-wrap:nowrap"><b class="sp" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name || c.username || 'Клієнт')}</b><span class="small muted" style="white-space:nowrap">${ago(c.last_message_at)}</span></div>
        <div class="ib-ch">${chTag(c.channels)}${c.clients ? `<span class="small muted" title="Клієнт у базі">${ic('user', 'sm')} ${esc(c.clients.name || c.clients.phone)}</span>` : ''}</div>
        <div class="small ib-prev">${c.last_direction === 'out' ? ic('corner-down-left', 'sm') + ' ' : ''}${esc(c.last_message_text || '')}</div>
        ${urg ? `<div class="small ib-why">${ic('flame', 'sm')} ${esc(c.urgent_reason || c.ai_summary || 'чекає відповіді ' + ago(c.last_in_at || c.last_message_at))}</div>` : ''}
        </div>${un ? `<span class="nbadge new" title="Непрочитані: цю розмову ще ніхто не відкривав">${c.unread}</span>` : ''}
      </div>`; }).join('') || `<div class="empty">${ic('check-check')}${IB.filter === 'wait' || IB.filter === 'urgent' ? 'Усім відповіли' : IB.filter === 'new' ? 'Непрочитаних немає' : 'Розмов немає'}</div>`;
  },
  async open(id) {
    IB.conv = IB.list.find(c => c.id === id) || await q(sb.from('conversations').select('*, channels(id,name,kind,brand,color), clients(name,phone)').eq('id', id).single());
    $('.inbox')?.classList.add('has-conv');
    const rows = await q(sb.from('messages').select('*').eq('conversation_id', id).order('created_at', { ascending: false }).limit(200));
    IB.more = rows.length === 200; IB.msgs = rows.reverse();
    if (IB.conv.unread) { await sb.from('conversations').update({ unread: 0 }).eq('id', id); IB.conv.unread = 0; Notify.refresh(); }
    this.drawChat(); this.drawList(); this.drawSide();
  },
  async older() {
    const first = IB.msgs[0]; if (!first) return;
    const rows = await q(sb.from('messages').select('*').eq('conversation_id', IB.conv.id).lt('created_at', first.created_at).order('created_at', { ascending: false }).limit(200));
    IB.more = rows.length === 200; IB.msgs = rows.reverse().concat(IB.msgs);
    const box = $('#ibm'); const h = box.scrollHeight; this.drawChat(true); $('#ibm').scrollTop = $('#ibm').scrollHeight - h;
  },
  drawChat(keepScroll) {
    const c = IB.conv; if (!c || !$('#ibchat')) return;
    const tm = s => new Date(s).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    const day = s => { const d = new Date(s), t = localDate(), k = localDate(d); return k === t ? 'Сьогодні' : k === addDays(t, -1) ? 'Вчора' : d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
    const draft = $('#ibt')?.value || '';
    let last = '';
    const bubble = m => {
      const atts = (m.attachments || []);
      const imgs = atts.filter(a => a.url && /photo|image|picture/.test(a.type || ''));
      // допис, Reels або історія з Instagram: підпис, спроба показати картинку і посилання
      const shared = atts.filter(a => /^(share|story_reply|story_mention)$/.test(a.type || ''));
      const other = atts.filter(a => !(a.url && /photo|image|picture/.test(a.type || '')) && !shared.includes(a));
      const shLabel = a => a.type === 'story_reply' ? 'Відповідь на вашу історію' : a.type === 'story_mention' ? 'Згадав вас в історії' : /reel/i.test(a.kind || '') ? 'Reels з Instagram' : 'Допис з Instagram';
      const shHtml = shared.map(a => `<div class="shared"><div class="small sh-l">${ic('aperture', 'sm')} ${shLabel(a)}</div>${a.name ? `<div class="small"><b>${esc(a.name)}</b></div>` : ''}${a.text ? `<div class="small muted">${esc(a.text)}</div>` : ''}${!a.url ? '' : a.media === 'gone' ? `<div class="small muted">${a.type === 'share' ? 'Допис уже недоступний в Instagram' : 'Історія вже зникла з Instagram (вони живуть 24 години)'}</div>` : a.media === 'image' ? `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="${shLabel(a)}" loading="lazy"></a>`
        : a.media === 'video' ? `<video controls preload="none" playsinline src="${esc(a.url)}"></video><a href="${esc(a.url)}" target="_blank" rel="noopener"><span>${ic('external-link', 'sm')} відкрити відео</span></a>`
        : `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="" loading="lazy" onerror="this.remove()"><span>${ic('external-link', 'sm')} відкрити</span></a>`}</div>`).join('');
      const text = esc(m.text || '').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
      return `${shHtml}${(imgs.length && /^\[(image|photo|picture|фото)\]$/i.test(m.text || '')) || (shared.length && /^\[[^\]]*\]$/.test(m.text || '')) ? '' : text}${imgs.map(a => `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="Фото" loading="lazy"></a>`).join('')}${other.filter(a => a.url).map(a => `<div><a href="${esc(a.url)}" target="_blank" rel="noopener">${ic('external-link', 'sm')} вкладення</a></div>`).join('')}`;
    };
    $('#ibchat').style.cssText = chVars(c.channels); $('#ibchat').classList.add('ch');
    $('#ibchat').innerHTML = `<div class="ib-head"><div class="row" style="flex-wrap:nowrap"><button class="i ib-back" aria-label="Назад" onclick="IB.conv=null;$('.inbox').classList.remove('has-conv')">${ic('chevron-left')}</button>
        ${avatar(c)}<div class="sp" style="min-width:0"><div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(c.name || c.username || 'Клієнт')}</b> ${c.username ? `<span class="small muted">${esc(c.username.startsWith('@') ? c.username : '@' + c.username)}</span>` : ''}</div><div class="ib-ch">${chTag(c.channels)}${c.ai_summary ? `<span class="small muted">${esc(c.ai_summary)}</span>` : ''}</div></div>
        <button class="s" onclick="PAGES.inbox.setStatus('${c.status === 'done' ? 'open' : 'done'}')">${c.status === 'done' ? ic('rotate-ccw', 'sm') + ' Відкрити знову' : ic('check-check', 'sm') + ' Завершити'}</button></div>
        <div class="row" style="margin-top:8px"><button class="s" onclick="PAGES.inbox.linkClient()">${ic('user', 'sm')} ${c.clients ? esc(c.clients.name || c.clients.phone) : 'Клієнт'}</button>
        <button class="s" onclick="PAGES.inbox.newOrder()">${ic('plus', 'sm')} Замовлення</button>
        ${c.needs_reply && c.status !== 'done' ? `<button class="s" title="Клієнт не чекає відповіді (наприклад, подякував)" onclick="PAGES.inbox.noReply()">${ic('check', 'sm')} Відповідь не потрібна</button>` : ''}
        <button class="s" title="Повернути розмові позначку «непрочитано», щоб не забути про неї" onclick="PAGES.inbox.markUnread()">${ic('mail', 'sm')} Непрочитане</button></div></div>
      <div class="ib-msgs" id="ibm">${IB.more ? `<button class="s ghost" style="align-self:center" onclick="PAGES.inbox.older()">Показати раніші повідомлення</button>` : ''}
        ${IB.msgs.map(m => { const d = day(m.created_at); const sep = d !== last ? `<div class="day-sep">${d}</div>` : ''; last = d; return `${sep}<div class="msg ${m.direction}"><div class="bubble">${bubble(m)}</div>
          <div class="meta">${tm(m.created_at)}${m.direction === 'out' && m.sent_by ? ', ' + esc(staffName(m.sent_by)) : ''}${m.direction === 'note' ? ', нотатка для команди' : ''}${m.status === 'error' ? ` <span style="color:var(--err)">не надіслано: ${esc(m.error)}</span>` : ''}</div></div>`; }).join('') || `<div class="empty">Повідомлень ще немає</div>`}</div>
      <div class="ib-comp"><textarea id="ibt" placeholder="Відповідь від «${esc(c.channels?.name || 'магазину')}»… (Ctrl+Enter — надіслати)" aria-label="Відповідь"></textarea>
        <div class="row"><button class="s" id="ibdraft" title="Помічник напише чернетку відповіді" onclick="PAGES.inbox.draft()">${ic('sparkles', 'sm')} Чернетка</button><button class="s" onclick="PAGES.inbox.side('pay')">${ic('credit-card', 'sm')} Оплата</button><button class="s" onclick="PAGES.inbox.side('photos')">${ic('image', 'sm')} Фото</button><button class="s" onclick="PAGES.inbox.note()">${ic('sticky-note', 'sm')} Нотатка</button><span class="sp"></span><button class="p" id="ibsend">${ic('send', 'sm')} Надіслати</button></div></div>`;
    if (draft) $('#ibt').value = draft;
    $('#ibt').oninput = () => this.grow(); this.grow();
    const box = $('#ibm'); if (!keepScroll) box.scrollTop = box.scrollHeight;
    $$('#ibm img').forEach(i => i.addEventListener('load', () => { if (!keepScroll && box.scrollHeight - box.scrollTop - box.clientHeight < 400) box.scrollTop = box.scrollHeight; }, { once: true }));
    $('#ibt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) this.send(); };
    $('#ibsend').onclick = () => this.send();
  },
  // поле відповіді росте разом з текстом, щоб було видно все написане (довге повідомлення про оплату, чернетку)
  grow() { const ta = $('#ibt'); if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, Math.max(150, Math.round(innerHeight * .42))) + 'px'; },
  onIncoming(m) {
    if (IB.conv?.id === m.conversation_id && !IB.msgs.find(x => x.id === m.id)) { IB.msgs.push(m); this.drawChat(); sb.from('conversations').update({ unread: 0 }).eq('id', m.conversation_id).then(() => {}); }
  },
  async send(imageUrl) {
    const text = imageUrl ? '' : $('#ibt').value.trim(); if ((!text && !imageUrl) || !IB.conv) return;
    const btn = $('#ibsend'); if (btn) btn.disabled = true;
    const { error } = await fn('inbox-send', { action: 'send', conversation_id: IB.conv.id, text, image_url: imageUrl || undefined });
    if (btn) btn.disabled = false;
    if (error) toast('Не надіслано: ' + error, 'err'); else if (!imageUrl && $('#ibt')) $('#ibt').value = '';
    await this.open(IB.conv.id);
    return !error;
  },
  async note() {
    const text = $('#ibt').value.trim(); if (!text) return toast('Напишіть нотатку в полі відповіді — її побачить лише команда', 'err');
    await q(sb.from('messages').insert({ conversation_id: IB.conv.id, direction: 'note', text, sent_by: S.user.id }));
    $('#ibt').value = ''; this.open(IB.conv.id);
  },
  async setStatus(st) { await q(sb.from('conversations').update({ status: st, urgent: false, needs_reply: false }).eq('id', IB.conv.id)); Object.assign(IB.conv, { status: st, urgent: false, needs_reply: false }); await this.loadList(); this.drawChat(); Notify.refresh(); },
  // як в Instagram: повернути позначку «непрочитано», щоб до розмови повернулись (ви або колега)
  async markUnread() {
    const c = IB.conv; if (!c) return;
    await q(sb.from('conversations').update({ unread: Math.max(1, c.unread || 0) }).eq('id', c.id));
    IB.conv = null; $('.inbox')?.classList.remove('has-conv');
    const box = $('#ibchat'); if (box) { box.classList.remove('ch'); box.style.cssText = ''; box.innerHTML = `<div class="empty">${ic('messages-square')}Оберіть розмову зліва</div>`; }
    await this.loadList(); this.drawSide(); Notify.refresh(); toast('Позначено як непрочитане');
  },
  async noReply() { await q(sb.from('conversations').update({ needs_reply: false, urgent: false }).eq('id', IB.conv.id)); Object.assign(IB.conv, { needs_reply: false, urgent: false }); await this.loadList(); this.drawChat(); Notify.refresh(); },
  async draft(hint) {
    if (!IB.conv) return toast('Оберіть розмову', 'err');
    const btn = $('#ibdraft'); if (btn) btn.disabled = true; toast('Помічник пише чернетку…');
    const { data, error } = await fn('assistant', { action: 'draft', conversation_id: IB.conv.id, hint });
    if ($('#ibdraft')) $('#ibdraft').disabled = false;
    if (error) return toast(error, 'err');
    if ($('#ibt')) { $('#ibt').value = data.text; this.grow(); $('#ibt').focus(); }
  },
  async linkClient() {
    const c = IB.conv;
    const m = modal('Клієнт розмови', `${c.clients ? `<p style="margin-top:0">Прив'язано: <b>${esc(c.clients.name || '')}</b> ${esc(c.clients.phone || '')} <a href="#/clients/${c.client_id}">відкрити картку</a></p>` : ''}
      <div class="row"><input id="lcq" class="sp" type="search" placeholder="Телефон або ім'я"><button id="lcs">${ic('search', 'sm')} Знайти</button></div><div id="lcr" style="margin-top:8px"></div>
      <h3>Новий клієнт</h3><div class="form"><label class="f">Ім'я<input id="lcn" value="${esc(c.name || '')}"></label><label class="f">Телефон<input id="lcp" inputmode="tel"></label><label class="f">Instagram<input id="lci" value="${c.channels?.kind === 'instagram' ? esc(c.username || '') : ''}"></label></div>
      <button class="p" style="margin-top:12px" id="lcc">${ic('user-plus', 'sm')} Створити і прив'язати</button>`);
    const bind = async cid => { await q(sb.from('conversations').update({ client_id: cid }).eq('id', c.id)); m.close(); await this.loadList(); this.open(c.id); };
    const find = async () => {
      const v = $('#lcq', m.el).value.trim(); if (!v) return; const d = v.replace(/\D/g, '');
      const rows = await q(d.length >= 5 ? sb.from('clients').select('*').ilike('phone', `%${d.slice(-9)}%`).limit(10) : sb.from('clients').select('*').ilike('name', `%${v.replace(/[%,()]/g, ' ')}%`).limit(10));
      $('#lcr', m.el).innerHTML = rows.map(r => `<div class="row cline"><span class="sp">${esc(r.name || '')} <span class="muted small">${esc(r.phone || '')}</span></span><button class="s" data-id="${r.id}">Прив'язати</button></div>`).join('') || '<span class="muted">Не знайдено</span>';
      $$('[data-id]', m.el).forEach(b => b.onclick = () => bind(b.dataset.id));
    };
    $('#lcs', m.el).onclick = find; $('#lcq', m.el).onkeydown = e => { if (e.key === 'Enter') find(); };
    $('#lcc', m.el).onclick = async () => {
      const ph = PAGES.clients.normPhone($('#lcp', m.el).value);
      if (ph) { const ex = await q(sb.from('clients').select('id').eq('phone', ph).maybeSingle()); if (ex) return bind(ex.id); }
      const row = await q(sb.from('clients').insert({ name: $('#lcn', m.el).value || null, phone: ph || null, instagram: $('#lci', m.el).value || null, source: c.channels?.kind === 'facebook' ? 'other' : c.channels?.kind }).select().single());
      bind(row.id);
    };
  },
  newOrder() {
    const c = IB.conv; if (!c) return;
    const channel = { instagram: 'instagram', telegram: 'telegram', viber: 'viber', facebook: 'other' }[c.channels?.kind] || 'other';
    PAGES.orders.edit(null, { channel, name: c.clients?.name || c.name || '', phone: c.clients?.phone || '', instagram: c.channels?.kind === 'instagram' ? c.username || '' : '' });
  },
  notifyBox(btn) {
    const old = $('#ibpop'); if (old) { old._close(); return; }
    const c = Sound.cfg, N = window.Notification, perm = N ? N.permission : 'none';
    const pop = document.createElement('div'); pop.id = 'ibpop'; pop.className = 'pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Сповіщення');
    pop.innerHTML = `<label class="sw"><input type="checkbox" id="snd-on" ${c.on ? 'checked' : ''}><span class="sw-ui" aria-hidden="true"></span><span>Звук нових повідомлень</span></label>
      <div><div class="row" style="flex-wrap:nowrap"><label for="snd-vol" class="sp small muted">Гучність</label><output id="snd-out" for="snd-vol" class="small"><b>${c.vol}%</b></output></div>
        <div class="row vol" style="flex-wrap:nowrap">${ic('volume-x', 'sm')}<input type="range" id="snd-vol" class="sp" min="0" max="100" step="5" value="${c.vol}" ${c.on ? '' : 'disabled'}>${ic('volume-2', 'sm')}</div></div>
      <div><div class="small muted" id="snd-tl" style="margin-bottom:6px">Звук: натисніть, щоб послухати й обрати</div>
        <div class="tones" role="radiogroup" aria-labelledby="snd-tl">${Object.entries(TONES).map(([k, t]) => `<button class="s" role="radio" data-tone="${k}" aria-checked="${c.tone === k}">${esc(t.name)}</button>`).join('')}</div></div>
      <div class="pop-sep"></div>
      <div class="small" id="snd-perm"></div>
      <div class="small muted">Діє лише на цьому пристрої: у кожного свій звук і гучність.</div>`;
    document.body.appendChild(pop);
    const place = () => { const r = btn.getBoundingClientRect(), w = pop.offsetWidth; pop.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px'; pop.style.top = Math.min(r.bottom + 8, innerHeight - pop.offsetHeight - 8) + 'px'; };
    const sync = () => { const m = Sound.muted; btn.innerHTML = `${ic(m ? 'bell-off' : 'bell', 'sm')} <span>${m ? 'Звук вимкнено' : 'Сповіщення'}</span>`; };
    const out = e => { if (!pop.contains(e.target) && !btn.contains(e.target)) pop._close(); };
    const key = e => { if (e.key === 'Escape') { pop._close(); btn.focus(); } };
    pop._close = () => { pop.remove(); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key); removeEventListener('resize', place); btn.setAttribute('aria-expanded', 'false'); };
    document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key); addEventListener('resize', place);
    btn.setAttribute('aria-expanded', 'true'); place();
    $('#snd-on', pop).onchange = e => { Sound.save({ on: e.target.checked }); $('#snd-vol', pop).disabled = !e.target.checked; sync(); if (e.target.checked) Sound.play(true); };
    $('#snd-vol', pop).oninput = e => { const v = +e.target.value; Sound.save({ vol: v }); $('#snd-out', pop).innerHTML = `<b>${v}%</b>`; sync(); };
    $('#snd-vol', pop).onchange = () => { if (Sound.cfg.vol) Sound.play(true); };
    $$('[data-tone]', pop).forEach(b => b.onclick = () => { Sound.save({ tone: b.dataset.tone }); $$('[data-tone]', pop).forEach(x => x.setAttribute('aria-checked', x === b)); if (Sound.muted) toast('Звук вимкнено: увімкніть його і додайте гучність', 'err'); else Sound.play(true); });
    // пуш на цей пристрій
    const pushBox = async () => {
      const el = $('#snd-perm', pop); if (!el) return;
      const st = await Push.state();
      const iosSound = Push.ios() ? ' Якщо пуш приходить без звуку: Параметри iPhone → Сповіщення → White Flo CRM → увімкніть «Звуки» (і вимкніть режим «Без звуку» / фокусування).' : '';
      el.innerHTML = st === 'on' ? `<div>${ic('check', 'sm')} <b>Пуш на цей пристрій увімкнено.</b> Повідомлення клієнтів приходять, навіть коли CRM закрита (із затримкою до 1 хвилини).${iosSound}</div><div class="row" style="margin-top:8px"><button class="s" id="push-test">${ic('bell', 'sm')} Перевірити</button><button class="s ghost" id="push-off">Вимкнути</button></div>`
        : st === 'install' ? `Щоб пуш приходив на iPhone, відкрийте CRM з іконки на екрані «Додому» (Поділитися → «На початковий екран») і натисніть тут «Увімкнути пуш».`
        : st === 'denied' ? `Сповіщення заблоковані.${Push.ios() ? ' Параметри iPhone → Сповіщення → White Flo CRM → «Дозволити сповіщення» і «Звуки».' : ' Дозвольте їх для цього сайту в налаштуваннях браузера (значок замка біля адреси).'}`
        : st === 'unsupported' ? 'Цей браузер не підтримує пуш-сповіщення.'
        : `<button class="p" id="push-on">${ic('bell', 'sm')} Увімкнути пуш на цьому пристрої</button><div class="muted" style="margin-top:6px">Тоді повідомлення клієнтів приходитимуть зі звуком, навіть коли CRM закрита.</div>`;
      if ($('#push-on', pop)) $('#push-on', pop).onclick = async e => { e.target.disabled = true; try { const r = await Push.enable(); toast(r === 'on' ? 'Пуш увімкнено' : 'Сповіщення не дозволено', r === 'on' ? '' : 'err'); } catch (er) { toast(er.message || 'Не вдалося увімкнути пуш', 'err'); } pushBox(); };
      if ($('#push-off', pop)) $('#push-off', pop).onclick = async () => { await Push.disable(); toast('Пуш на цьому пристрої вимкнено'); pushBox(); };
      if ($('#push-test', pop)) $('#push-test', pop).onclick = async () => { const r = await navigator.serviceWorker.ready; r.showNotification('White Flo CRM', { body: 'Так виглядатиме сповіщення про нове повідомлення', tag: 'crm-test', icon: 'icon-192.png', silent: false }); };
    };
    pushBox();
    $('#snd-on', pop).focus();
  },
  toggleSide() { $('.inbox')?.classList.toggle('side-open'); },
  side(tab) { IB.side = tab; $('.inbox')?.classList.add('side-open'); this.drawSide(); },
  drawSide() {
    const el = $('#ibside'); if (!el) return;
    el.innerHTML = `<div class="tabs" style="margin-bottom:12px">${[['assistant', 'sparkles', 'Помічник'], ['pay', 'credit-card', 'Оплата'], ['photos', 'image', 'Фото']].map(([k, i, v]) => `<button class="${IB.side === k ? 'on' : ''}" onclick="PAGES.inbox.side('${k}')">${ic(i, 'sm')} ${v}</button>`).join('')}<span class="sp"></span><button class="s i ghost ib-close" aria-label="Закрити" onclick="PAGES.inbox.toggleSide()">${ic('x', 'sm')}</button></div><div id="ibsb"></div>`;
    const box = $('#ibsb');
    if (IB.side === 'pay') return payPanel(box, { onInsert: txt => { if (!$('#ibt')) return toast('Оберіть розмову', 'err'); $('#ibt').value = ($('#ibt').value ? $('#ibt').value + '\n\n' : '') + txt; $('.inbox').classList.remove('side-open'); this.grow(); $('#ibt').focus(); } });
    if (IB.side === 'photos') return PAGES.photos.picker(box, {
      canSend: () => !!IB.conv,
      onSend: async urls => { if (!IB.conv) return toast('Оберіть розмову', 'err'); let ok = 0; for (const u of urls) { if (await this.send(u)) ok++; else break; } if (ok) toast(ok === 1 ? 'Фото надіслано' : `Надіслано фото: ${ok}`); $('.inbox')?.classList.remove('side-open'); },
    });
    box.innerHTML = `<div class="grid">
      <button onclick="PAGES.inbox.triage(this)">${ic('flame', 'sm')} Що терміново? Розібрати вхідні</button>
      <div id="ibtri"></div>
      ${IB.conv ? `<div class="card" style="padding:12px;box-shadow:none"><div class="small muted">Чернетка для «${esc(IB.conv.name || 'клієнта')}»</div>
        <input id="ibhint" placeholder="Побажання: напр. запропонуй 25 троянд до 3000 грн" style="width:100%;margin:8px 0">
        <button class="p" onclick="PAGES.inbox.draft($('#ibhint').value)">${ic('sparkles', 'sm')} Написати відповідь</button></div>` : ''}
      <div class="ai-log" id="ailog">${IB.aiLog.map(l => `<div class="msg ${l.r === 'u' ? 'out' : 'in'}"><div class="bubble">${esc(l.t).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>
      <div class="row" style="flex-wrap:nowrap"><input id="aiq" class="sp" placeholder="Спитати помічника…" onkeydown="if(event.key==='Enter')PAGES.inbox.ask()"><button class="i" aria-label="Спитати" onclick="PAGES.inbox.ask()">${ic('send')}</button></div>
      <div class="small muted">Напр.: «які замовлення сьогодні ще не оплачені?», «чим замінити півонії в букеті?», «перепиши відповідь ввічливіше».</div></div>`;
  },
  async triage(btn) {
    btn.disabled = true; $('#ibtri').innerHTML = '<div class="muted small">Помічник читає переписки…</div>';
    const { data, error } = await fn('assistant', { action: 'triage' });
    btn.disabled = false;
    if (error) { $('#ibtri').innerHTML = `<div class="note bad">${esc(error)}</div>`; return; }
    $('#ibtri').innerHTML = `<div class="small" style="margin-bottom:8px">${esc(data.summary || '')}</div>` + (data.items || []).filter(it => it.needs_reply !== false).map(it => {
      const c = IB.list.find(x => x.id === it.id);
      return `<div class="ib-item ${it.urgent ? 'urg' : ''}" onclick="PAGES.inbox.open('${it.id}')"><div class="bd"><b>${it.urgent ? ic('flame', 'sm') + ' ' : ''}${esc(c?.name || 'Клієнт')}</b><div class="small">${esc(it.reason || '')}</div><div class="small muted">${esc(it.next || '')}</div></div></div>`;
    }).join('');
    this.loadList(); Notify.refresh();
  },
  async ask() {
    const qn = $('#aiq').value.trim(); if (!qn) return;
    IB.aiLog.push({ r: 'u', t: qn }); IB.aiLog.push({ r: 'a', t: '…' }); this.drawSide();
    const { data, error } = await fn('assistant', { action: 'ask', question: qn, conversation_id: IB.conv?.id });
    IB.aiLog[IB.aiLog.length - 1].t = error ? 'Не вдалося: ' + error : data.text;
    this.drawSide(); const l = $('#ailog'); if (l) l.scrollTop = l.scrollHeight;
  },
};

/* ---------- Налаштування: канали і помічник ---------- */
PAGES.channelsSettings = async box => {
  const rows = await q(sb.from('channels').select('*').order('created_at'));
  const a = S.settings.assistant || {};
  const own = isOwner();
  box.innerHTML = `<div class="card"><h3>Канали</h3><div class="tw"><table><tr><th>Канал</th><th>Колір у переписках</th><th>Для чого</th><th>Акаунт</th><th>Стан</th><th></th></tr>
    ${rows.map(c => `<tr><td>${kindIc(c.kind, 'sm')} <b>${esc(c.name)}</b><div class="small muted">${esc(c.brand || '')}</div></td>
      <td>${c.purpose === 'photos' ? '<span class="muted small">не потрібен</span>' : own ? `<div class="swatches" role="group" aria-label="Колір каналу ${esc(c.name)}">${CH_PRESETS.map(([h, n]) => `<button class="${chColor(c).toLowerCase() === h.toLowerCase() ? 'on' : ''}" style="--ch:${h}" title="${n}" aria-label="${n}" aria-pressed="${chColor(c).toLowerCase() === h.toLowerCase()}" onclick="PAGES.channelsColor('${c.id}','${h}')"></button>`).join('')}</div>` : chTag(c)}</td>
      <td class="small">${c.purpose === 'photos' ? 'фото з групи → папки' : 'переписка з клієнтами'}</td><td>${esc(c.username || '')}</td><td>${c.connected_at ? '<span class="tag">підключено</span>' : '<span class="tag w">не підключено</span>'}${c.last_error ? `<div class="small" style="color:var(--err)">${esc(c.last_error)}</div>` : ''}</td>
      <td class="num" style="white-space:nowrap">${own ? `<button class="s" onclick="PAGES.channelsConnect('${c.id}')">${ic('plug', 'sm')} Підключити</button> <button class="s i d" aria-label="Видалити" onclick="PAGES.channelsDelete('${c.id}')">${ic('trash-2', 'sm')}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Ще немає каналів</td></tr>'}</table></div>
    <p class="small muted" style="margin:10px 0 0">Колір видно в «Переписках» біля кожної розмови: одразу зрозуміло, з якого акаунта пишуть і від чийого імені ви відповідаєте.</p>
    ${own ? `<div class="row" style="margin-top:12px"><button onclick="PAGES.channelsAdd('instagram')">${ic('plus', 'sm')} Instagram</button><button onclick="PAGES.channelsAdd('telegram')">${ic('plus', 'sm')} Telegram-бот</button><button onclick="PAGES.channelsAdd('viber')">${ic('plus', 'sm')} Viber-бот</button><button onclick="PAGES.channelsAdd('facebook')">${ic('plus', 'sm')} Facebook</button><button onclick="PAGES.channelsAdd('telegram','photos')">${ic('images', 'sm')} Telegram-група з фото</button></div>` : '<p class="small muted">Підключає канали власник.</p>'}</div>
    <div class="card" style="margin-top:12px"><h3>Помічник Claude</h3>
      <label class="f">Вважати терміновим, якщо клієнт чекає відповіді довше, хв<input id="asm" type="number" value="${esc(a.urgent_minutes ?? 10)}" style="max-width:130px"></label>
      <label class="f" style="margin-top:10px">Інструкція для помічника: стиль відповідей, правила магазину<textarea id="asp" style="min-height:170px">${esc(a.prompt || '')}</textarea></label>
      <button class="p" style="margin-top:12px" onclick="PAGES.settings.saveSetting('assistant',{...S.settings.assistant,urgent_minutes:num($('#asm').value)||10,prompt:$('#asp').value})">Зберегти</button>
      <p class="small muted">Помічник працює через ключ Anthropic API, який зберігається на сервері (Supabase → Edge Functions → Secrets, <b>ANTHROPIC_API_KEY</b>) і ніколи не потрапляє в браузер.</p></div>`;
};
PAGES.channelsAdd = (kind, purpose = 'chat') => {
  const def = purpose === 'photos' ? 'Фото з Telegram' : KIND_NAME[kind];
  const brands = (S.settings.payment_sites || []).map(s => s.label);
  const m = modal(purpose === 'photos' ? 'Telegram-група з фото' : `Новий канал: ${def}`, `<div class="form"><label class="f">Бренд<select id="chb">${brands.map(b => `<option>${esc(b)}</option>`).join('')}<option>Second Flowers</option></select></label>
    <label class="f">Назва<input id="chn" value="${purpose === 'photos' ? def : def + ' ' + esc(brands[0] || '')}"></label></div><button class="p" style="margin-top:12px" id="chs">Далі</button>`);
  if (purpose !== 'photos') $('#chb', m.el).onchange = e => $('#chn', m.el).value = `${def} ${e.target.value}`;
  $('#chs', m.el).onclick = async () => {
    // новий Instagram отримує ще не зайнятий колір, решта — колір свого месенджера
    const used = (await q(sb.from('channels').select('color'))).map(r => (r.color || '').toLowerCase());
    const color = purpose === 'photos' ? null : kind === 'instagram' ? (IG_COLORS.find(h => !used.includes(h.toLowerCase())) || KIND_COLOR.instagram) : KIND_COLOR[kind] || null;
    const row = await q(sb.from('channels').insert({ kind, purpose, color, name: $('#chn', m.el).value || def, brand: $('#chb', m.el).value, shop_id: S.shop || null }).select().single());
    m.close(); await route(); PAGES.channelsConnect(row.id);
  };
};
PAGES.channelsColor = async (id, color) => { await q(sb.from('channels').update({ color }).eq('id', id)); route(); };
PAGES.channelsDelete = async id => { if (await confirmBox('Видалити канал разом з його перепискою в CRM?', { ok: 'Видалити канал', danger: true })) { await q(sb.from('channels').delete().eq('id', id)); route(); } };
PAGES.channelsConnect = async id => {
  const c = (await q(sb.from('channels').select('*').eq('id', id).single()));
  const help = c.purpose === 'photos' ? `<ol class="small"><li>У Telegram відкрийте <b>@BotFather</b> → /newbot → придумайте назву (напр. «White Flo фото»).</li><li>Там само: /mybots → ваш бот → Bot Settings → <b>Group Privacy → Turn off</b> — інакше бот не бачить фото в групі.</li><li>Додайте бота у вашу групу з фото (у групі з темами — зробіть адміністратором).</li><li>Вставте токен бота нижче.</li></ol><p class="small muted">Кожне нове фото з групи з'явиться в розділі «Фото»: окрема папка на групу або на тему групи. Старі фото бот не бачить — їх можна завантажити в «Фото» цілою папкою з вивантаження Telegram.</p>` : {
    telegram: `<ol class="small"><li>Відкрийте в Telegram <b>@BotFather</b> → /newbot → придумайте назву (напр. «White Flo Kyiv»).</li><li>Скопіюйте токен, який він видасть, і вставте нижче.</li><li>Клієнти пишуть боту — повідомлення з'являються тут. (Можна підключити бота до бізнес-акаунта Telegram: Налаштування → Telegram для бізнесу → Чат-боти.)</li></ol>`,
    viber: `<ol class="small"><li>Створіть бота на <b>partners.viber.com</b> (Create Bot Account).</li><li>Скопіюйте «Token» і вставте нижче.</li></ol>`,
    instagram: `<ol class="small"><li>Відкрийте <a href="https://business.facebook.com/latest/settings/system_users" target="_blank" rel="noopener">Meta Business Suite → Налаштування → Системні користувачі</a> (компанія WHITE FLO).</li><li>Оберіть <b>WhiteFloDirectBot</b> → «Призначити об'єкти»: додайте <b>сторінки</b> Facebook і <b>акаунти Instagram</b> White Flo та Broom Room (повний доступ).</li><li>«Створити маркер» → застосунок <b>Flowers Direct Agent</b> → термін «Ніколи» → дозволи: instagram_basic, instagram_manage_messages, pages_show_list, pages_manage_metadata, pages_messaging, business_management.</li><li>Скопіюйте маркер і вставте нижче. Для другого акаунта Instagram вставляти ще раз не треба — залиште поле порожнім.</li></ol><p class="small muted">Нові повідомлення CRM забирає сама раз на хвилину.</p>`,
    facebook: `<ol class="small"><li>У тому ж застосунку Meta додайте продукт Messenger, згенеруйте токен сторінки.</li><li>Вебхук — та сама адреса і код, що й для Instagram (з'являться після підключення).</li></ol>`,
  }[c.kind];
  const m = modal(`Підключити: ${c.name}`, `${help}<label class="f">Токен<input id="cht" type="password" autocomplete="off" placeholder="${c.connected_at ? 'вже збережено — залиште порожнім, щоб перепідключити' : 'вставте токен'}"></label>
    <button class="p" style="margin-top:12px" id="chc">${ic('plug', 'sm')} Підключити</button><div id="chr" style="margin-top:12px"></div>`);
  $('#chc', m.el).onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true;
    const { data, error } = await fn('inbox-send', { action: 'connect', channel_id: id, token: $('#cht', m.el).value });
    btn.disabled = false;
    if (error) { $('#chr', m.el).innerHTML = `<div class="note bad">${esc(error)}</div>`; return; }
    if (data.choose) {
      $('#chr', m.el).innerHTML = `<p>Який акаунт підключити до «${esc(c.name)}»?</p>` + data.choose.map(a => `<button data-acc="${esc(a.id)}" style="margin:3px">${a.ig ? '@' + esc(a.ig) : esc(a.page)}${a.ig ? ` <span class="small muted">${esc(a.page)}</span>` : ''}</button>`).join('');
      $$('[data-acc]', m.el).forEach(b => b.onclick = async () => {
        b.disabled = true;
        const r2 = await fn('inbox-send', { action: 'connect', channel_id: id, account_id: b.dataset.acc });
        $('#chr', m.el).innerHTML = r2.error ? `<div class="note bad">${esc(r2.error)}</div>` : `<div class="note ok">Підключено ${esc(r2.data.username || '')}. Перші повідомлення з'являться в «Переписках» протягом хвилини.</div>`;
      });
      return;
    }
    $('#chr', m.el).innerHTML = `<div class="note ok">Підключено ${esc(data.username || '')}.${['instagram', 'facebook'].includes(c.kind) ? ' Перші повідомлення з’являться в «Переписках» протягом хвилини.' : c.purpose === 'photos' ? ' Надішліть будь-яке фото в групу — воно з’явиться в розділі «Фото».' : ''}</div>`;
  };
};
