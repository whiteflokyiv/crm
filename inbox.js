/* ===== Переписки, сповіщення, помічник Claude, оплата IBAN ===== */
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
const KIND_ICON = { instagram: '📸', telegram: '✈️', viber: '💜', facebook: '📘' };
const IB = { conv: null, filter: 'all', channel: '', search: '', list: [], msgs: [], channels: [], side: 'assistant', sub: null, aiLog: [] };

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
  const st = { site: sites[0], ent: ents.find(e => e.is_default) || ents[0] };
  root.innerHTML = `
    <div class="small muted" style="margin-bottom:4px">Магазин</div><div class="chips" data-k="site">${sites.map((s, i) => `<button data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(s.label)}</button>`).join('')}</div>
    <div class="small muted" style="margin:8px 0 4px">ФОП</div><div class="chips" data-k="ent">${ents.map(e => `<button data-id="${e.id}" class="${e === st.ent ? 'on' : ''}">${esc(e.name.replace(/^ФОП (\S+) (\S)\S* (\S)\S*$/, 'ФОП $1 $2.$3.'))}</button>`).join('')}</div>
    <div class="form" style="margin-top:8px"><label class="f">Сума, ₴<input data-f="a" type="number" step="0.01" inputmode="decimal" value="${esc(amount)}"></label><label class="f">№ замовлення<input data-f="o" value="${esc(order)}"></label></div>
    <div class="qr" data-f="qr"></div><div class="small muted" data-f="pp" style="text-align:center"></div>
    <div class="row" style="margin-top:6px"><input data-f="l" class="sp" readonly placeholder="Введіть суму"></div>
    <div class="row" style="margin-top:6px"><button class="p" data-b="copy">Копіювати посилання</button><button data-b="msg">Копіювати повідомлення</button>${onInsert ? '<button data-b="ins">↩ У чат</button>' : ''}</div>`;
  const $f = k => $(`[data-f="${k}"]`, root);
  let text = '';
  const upd = () => {
    const a = num($f('a').value); const o = $f('o').value.trim();
    $f('qr').innerHTML = ''; $f('l').value = ''; text = '';
    if (!(a > 0) || !st.ent) { $f('pp').textContent = 'Введіть суму — з’явиться QR-код і посилання'; return; }
    const L = payLinks(st.ent, st.site, a, o);
    $f('l').value = L.link; $f('pp').textContent = `${money(a)} → ${st.ent.name} · ${L.purpose}`;
    if (window.QRCode) new QRCode($f('qr'), { text: L.nbu, width: 170, height: 170 });
    text = `Посилання на оплату ${money(a)}${o ? ` (замовлення №${o})` : ''} 💳\n${L.link}\n\nОтримувач: ${st.ent.name}\nIBAN: ${st.ent.iban}\nПризначення: ${L.purpose}\nПісля оплати надішліть, будь ласка, квитанцію 🌷`;
  };
  $$('[data-k="site"] button', root).forEach(b => b.onclick = () => { st.site = sites[+b.dataset.i]; $$('[data-k="site"] button', root).forEach(x => x.classList.toggle('on', x === b)); upd(); });
  $$('[data-k="ent"] button', root).forEach(b => b.onclick = () => { st.ent = ents.find(e => e.id === b.dataset.id); $$('[data-k="ent"] button', root).forEach(x => x.classList.toggle('on', x === b)); upd(); });
  $f('a').oninput = upd; $f('o').oninput = upd;
  $('[data-b="copy"]', root).onclick = () => $f('l').value && copy($f('l').value);
  $('[data-b="msg"]', root).onclick = () => text && copy(text);
  if (onInsert) $('[data-b="ins"]', root).onclick = () => text && onInsert(text);
  upd();
}
// заміна старого вікна оплати в касі/замовленнях
window.showIbanModal = (entityId, amount, purpose) => {
  const m = modal('Посилання на оплату', '<div id="pp-root"></div>');
  const order = (String(purpose || '').match(/№\s*(\S+)/) || [])[1] || '';
  payPanel($('#pp-root', m.el), { amount: amount ? r2(amount) : '', order });
};

/* ---------- глобальні сповіщення ---------- */
const Notify = {
  unanswered: 0, urgent: 0, started: false,
  beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.18); } catch {} },
  async refresh() {
    if (!S.profile || S.profile.role === 'courier') return;
    const mins = num(S.settings.assistant?.urgent_minutes) || 10;
    const { data } = await sb.from('conversations').select('id,urgent,last_in_at').eq('last_direction', 'in').neq('status', 'done').limit(500);
    if (!data) return;
    const lim = Date.now() - mins * 60000;
    this.unanswered = data.length;
    this.urgent = data.filter(c => c.urgent || (c.last_in_at && new Date(c.last_in_at).getTime() < lim)).length;
    this.paint();
  },
  paint() {
    $$('a[href="#/inbox"]').forEach(a => {
      let b = $('.nbadge', a); if (!b) { b = document.createElement('b'); b.className = 'nbadge'; a.appendChild(b); }
      b.textContent = this.unanswered || ''; b.classList.toggle('urg', this.urgent > 0); b.style.display = this.unanswered ? '' : 'none';
    });
    let bar = $('#urgbar');
    const show = this.urgent > 0 && !location.hash.startsWith('#/inbox');
    if (show && $('main')) {
      if (!bar) { bar = document.createElement('a'); bar.id = 'urgbar'; bar.href = '#/inbox'; $('main').prepend(bar); }
      bar.textContent = `⚠️ ${this.urgent} ${this.urgent === 1 ? 'клієнт чекає' : 'клієнти чекають'} відповіді — відкрити переписки`;
    } else if (bar) bar.remove();
  },
  start() {
    if (this.started || !S.profile || S.profile.role === 'courier') return;
    this.started = true;
    sb.channel('inbox-global').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'direction=eq.in' }, async p => {
      const m = p.new;
      const { data: c } = await sb.from('conversations').select('name,channels(name,kind)').eq('id', m.conversation_id).maybeSingle();
      const title = `${KIND_ICON[c?.channels?.kind] || '💬'} ${c?.name || 'Клієнт'} · ${c?.channels?.name || ''}`;
      if (!(location.hash.startsWith('#/inbox') && IB.conv?.id === m.conversation_id && !document.hidden)) {
        this.beep(); toast(`${title}: ${(m.text || '').slice(0, 80)}`);
        if (window.Notification && Notification.permission === 'granted' && document.hidden) {
          const n = new Notification(title, { body: m.text || 'Нове повідомлення', tag: m.conversation_id });
          n.onclick = () => { window.focus(); location.hash = '#/inbox/' + m.conversation_id; };
        }
      }
      if (location.hash.startsWith('#/inbox')) PAGES.inbox.onIncoming(m);
      this.refresh();
    }).subscribe();
    this.refresh(); setInterval(() => this.refresh(), 60000);
    window.addEventListener('hashchange', () => setTimeout(() => this.paint(), 50));
  },
};

/* ---------- сторінка «Переписки» ---------- */
PAGES.inbox = {
  async render(el, id) {
    IB.channels = await q(sb.from('channels').select('*').order('name'));
    el.innerHTML = `<div class="row" style="margin-bottom:8px"><h1 class="sp" style="margin:0">Переписки</h1>
        ${window.Notification && Notification.permission !== 'granted' ? '<button class="s" onclick="Notification.requestPermission().then(()=>route())">🔔 Увімкнути сповіщення</button>' : ''}
        <button class="s" onclick="PAGES.inbox.toggleSide()">✨ Помічник / 💳 Оплата</button></div>
      ${IB.channels.length ? '' : `<div class="card" style="margin-bottom:10px">Канали ще не підключені. ${isOwner() ? '<a href="#/settings" onclick="PAGES.settings.tab=\'channels\'">Підключити Instagram, Telegram, Viber →</a>' : 'Попросіть власника підключити їх у Налаштуваннях.'}</div>`}
      <div class="inbox">
        <div class="ib-list card"><input id="ibs" placeholder="Пошук…" value="${esc(IB.search)}">
          <div class="chips" style="margin:8px 0">${[['all', 'Усі'], ['wait', 'Без відповіді'], ['urgent', '🔥 Терміново'], ['done', 'Завершені']].map(([k, v]) => `<button class="${IB.filter === k ? 'on' : ''}" data-f="${k}">${v}</button>`).join('')}</div>
          <select id="ibc" style="width:100%;margin-bottom:6px"><option value="">Усі канали</option>${IB.channels.map(c => `<option value="${c.id}" ${IB.channel === c.id ? 'selected' : ''}>${KIND_ICON[c.kind]} ${esc(c.name)}</option>`).join('')}</select>
          <div id="ibl"></div></div>
        <div class="ib-chat card" id="ibchat"><div class="empty">Оберіть розмову зліва</div></div>
        <div class="ib-side card" id="ibside"></div>
      </div>`;
    $('#ibs', el).oninput = e => { IB.search = e.target.value; this.drawList(); };
    $('#ibc', el).onchange = e => { IB.channel = e.target.value; this.loadList(); };
    $$('.ib-list .chips button', el).forEach(b => b.onclick = () => { IB.filter = b.dataset.f; $$('.ib-list .chips button', el).forEach(x => x.classList.toggle('on', x === b)); this.loadList(); });
    this.drawSide();
    await this.loadList();
    if (id) this.open(id); else if (IB.conv && innerWidth > 860 && IB.list.find(c => c.id === IB.conv.id)) this.open(IB.conv.id); else IB.conv = null;
    if (!this._sub) {
      this._sub = sb.channel('inbox-page').on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => { if (location.hash.startsWith('#/inbox')) { clearTimeout(this._t); this._t = setTimeout(() => this.loadList(), 400); } }).subscribe();
    }
  },
  async loadList() {
    let r = sb.from('conversations').select('*, channels(name,kind,brand), clients(name,phone)').order('last_message_at', { ascending: false, nullsFirst: false }).limit(300);
    if (IB.channel) r = r.eq('channel_id', IB.channel);
    if (IB.filter === 'done') r = r.eq('status', 'done'); else r = r.neq('status', 'done');
    if (IB.filter === 'wait' || IB.filter === 'urgent') r = r.eq('last_direction', 'in');
    IB.list = await q(r);
    this.drawList();
  },
  isUrgent(c) { const mins = num(S.settings.assistant?.urgent_minutes) || 10; return c.last_direction === 'in' && c.status !== 'done' && (c.urgent || (c.last_in_at && Date.now() - new Date(c.last_in_at) > mins * 60000)); },
  drawList() {
    const s = IB.search.toLowerCase();
    let list = IB.list.filter(c => !s || (c.name || '').toLowerCase().includes(s) || (c.username || '').toLowerCase().includes(s) || (c.last_message_text || '').toLowerCase().includes(s));
    if (IB.filter === 'urgent') list = list.filter(c => this.isUrgent(c));
    const ago = t => { if (!t) return ''; const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'щойно' : m < 60 ? m + ' хв' : m < 1440 ? Math.round(m / 60) + ' год' : dd(t.slice(0, 10)); };
    $('#ibl').innerHTML = list.map(c => `<div class="ib-item ${IB.conv?.id === c.id ? 'on' : ''} ${this.isUrgent(c) ? 'urg' : ''}" onclick="PAGES.inbox.open('${c.id}')">
        <div class="row"><b class="sp">${KIND_ICON[c.channels?.kind] || '💬'} ${esc(c.name || c.username || 'Клієнт')}</b><span class="small muted">${ago(c.last_message_at)}</span></div>
        <div class="small muted">${esc(c.channels?.name || '')}${c.clients ? ' · 👤 ' + esc(c.clients.name || c.clients.phone) : ''}</div>
        <div class="small ib-prev">${c.last_direction === 'out' ? '↩ ' : ''}${esc(c.last_message_text || '')}</div>
        ${c.unread ? `<span class="nbadge ${this.isUrgent(c) ? 'urg' : ''}">${c.unread}</span>` : ''}
        ${this.isUrgent(c) && (c.urgent_reason || c.ai_summary) ? `<div class="small" style="color:var(--err)">🔥 ${esc(c.urgent_reason || c.ai_summary)}</div>` : ''}
      </div>`).join('') || '<div class="empty">Немає розмов</div>';
  },
  async open(id) {
    IB.conv = IB.list.find(c => c.id === id) || await q(sb.from('conversations').select('*, channels(name,kind,brand), clients(name,phone)').eq('id', id).single());
    $('.inbox')?.classList.add('has-conv');
    IB.msgs = await q(sb.from('messages').select('*').eq('conversation_id', id).order('created_at').limit(500));
    if (IB.conv.unread) { await sb.from('conversations').update({ unread: 0 }).eq('id', id); IB.conv.unread = 0; Notify.refresh(); }
    this.drawChat(); this.drawList(); this.drawSide();
  },
  drawChat() {
    const c = IB.conv; if (!c) return;
    const t = s => new Date(s).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    $('#ibchat').innerHTML = `<div class="row ib-head"><button class="s ib-back" onclick="IB.conv=null;$('.inbox').classList.remove('has-conv')">‹</button>
        <div class="sp"><b>${KIND_ICON[c.channels?.kind] || ''} ${esc(c.name || c.username || 'Клієнт')}</b> ${c.username ? `<span class="small muted">${esc(c.username.startsWith('@') ? c.username : '@' + c.username)}</span>` : ''}<div class="small muted">${esc(c.channels?.name || '')}${c.ai_summary ? ' · ' + esc(c.ai_summary) : ''}</div></div>
        <button class="s" onclick="PAGES.inbox.linkClient()">👤 ${c.clients ? esc(c.clients.name || c.clients.phone) : 'Клієнт'}</button>
        <button class="s" onclick="PAGES.inbox.newOrder()">+ Замовлення</button>
        <button class="s" onclick="PAGES.inbox.setStatus('${c.status === 'done' ? 'open' : 'done'}')">${c.status === 'done' ? '↺ Відкрити' : '✓ Завершити'}</button></div>
      <div class="ib-msgs" id="ibm">${IB.msgs.map(m => `<div class="msg ${m.direction}"><div class="bubble">${esc(m.text || '').replace(/(https?:\/\/\S+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>')}
          ${(m.attachments || []).filter(a => a.url && /photo|image|picture/.test(a.type)).map(a => `<a href="${esc(a.url)}" target="_blank"><img src="${esc(a.url)}"></a>`).join('')}</div>
          <div class="small muted">${t(m.created_at)}${m.direction === 'out' && m.sent_by ? ' · ' + esc(staffName(m.sent_by)) : ''}${m.direction === 'note' ? ' · нотатка' : ''}${m.status === 'error' ? ` · <span style="color:var(--err)">не надіслано: ${esc(m.error)}</span>` : ''}</div></div>`).join('') || '<div class="empty">Повідомлень ще немає</div>'}</div>
      <div class="ib-comp"><textarea id="ibt" placeholder="Відповідь… (Ctrl+Enter — надіслати)"></textarea>
        <div class="row"><button class="s" onclick="PAGES.inbox.draft()">✨ Чернетка від помічника</button><button class="s" onclick="PAGES.inbox.side('pay')">💳 Оплата</button><button class="s" onclick="PAGES.inbox.note()">📝 Нотатка</button><span class="sp"></span><button class="p" id="ibsend">Надіслати</button></div></div>`;
    const box = $('#ibm'); box.scrollTop = box.scrollHeight;
    $('#ibt').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) this.send(); };
    $('#ibsend').onclick = () => this.send();
  },
  onIncoming(m) {
    if (IB.conv?.id === m.conversation_id) { IB.msgs.push(m); this.drawChatKeep(); sb.from('conversations').update({ unread: 0 }).eq('id', m.conversation_id); }
  },
  drawChatKeep() { const v = $('#ibt')?.value || ''; this.drawChat(); if ($('#ibt')) $('#ibt').value = v; },
  async send() {
    const text = $('#ibt').value.trim(); if (!text || !IB.conv) return;
    $('#ibsend').disabled = true;
    const { error } = await fn('inbox-send', { action: 'send', conversation_id: IB.conv.id, text });
    $('#ibsend').disabled = false;
    if (error) toast('Не надіслано: ' + error, 'err'); else $('#ibt').value = '';
    this.open(IB.conv.id);
  },
  async note() {
    const text = $('#ibt').value.trim(); if (!text) return toast('Напишіть нотатку в полі відповіді', 'err');
    await q(sb.from('messages').insert({ conversation_id: IB.conv.id, direction: 'note', text, sent_by: S.user.id }));
    $('#ibt').value = ''; this.open(IB.conv.id);
  },
  async setStatus(st) { await q(sb.from('conversations').update({ status: st, urgent: false }).eq('id', IB.conv.id)); IB.conv.status = st; await this.loadList(); this.drawChat(); Notify.refresh(); },
  async draft(hint) {
    if (!IB.conv) return toast('Оберіть розмову', 'err');
    const btn = event?.target; if (btn) btn.disabled = true; toast('Помічник пише чернетку…');
    const { data, error } = await fn('assistant', { action: 'draft', conversation_id: IB.conv.id, hint });
    if (btn) btn.disabled = false;
    if (error) return toast(error, 'err');
    if ($('#ibt')) { $('#ibt').value = data.text; $('#ibt').focus(); }
  },
  async linkClient() {
    const c = IB.conv;
    const m = modal('Клієнт розмови', `${c.clients ? `<p>Прив'язано: <b>${esc(c.clients.name || '')}</b> ${esc(c.clients.phone || '')} <a href="#/clients/${c.client_id}">картка →</a></p>` : ''}
      <div class="row"><input id="lcq" class="sp" placeholder="Телефон або ім'я"><button id="lcs">Знайти</button></div><div id="lcr" style="margin-top:8px"></div>
      <h3>Новий клієнт</h3><div class="form"><label class="f">Ім'я<input id="lcn" value="${esc(c.name || '')}"></label><label class="f">Телефон<input id="lcp"></label><label class="f">Instagram<input id="lci" value="${c.channels?.kind === 'instagram' ? esc(c.username || '') : ''}"></label></div>
      <button class="p" style="margin-top:8px" id="lcc">Створити і прив'язати</button>`);
    const bind = async cid => { await q(sb.from('conversations').update({ client_id: cid }).eq('id', c.id)); m.close(); await this.loadList(); this.open(c.id); };
    $('#lcs', m.el).onclick = async () => {
      const v = $('#lcq', m.el).value.trim(); const d = v.replace(/\D/g, '');
      const rows = await q(d.length >= 5 ? sb.from('clients').select('*').ilike('phone', `%${d.slice(-9)}%`).limit(10) : sb.from('clients').select('*').ilike('name', `%${v}%`).limit(10));
      $('#lcr', m.el).innerHTML = rows.map(r => `<div class="row cline"><span class="sp">${esc(r.name || '')} <span class="muted small">${esc(r.phone || '')}</span></span><button class="s" data-id="${r.id}">Прив'язати</button></div>`).join('') || '<span class="muted">Не знайдено</span>';
      $$('[data-id]', m.el).forEach(b => b.onclick = () => bind(b.dataset.id));
    };
    $('#lcc', m.el).onclick = async () => {
      const ph = PAGES.clients.normPhone($('#lcp', m.el).value);
      const row = await q(sb.from('clients').insert({ name: $('#lcn', m.el).value || null, phone: ph || null, instagram: $('#lci', m.el).value || null, source: c.channels?.kind === 'instagram' ? 'instagram' : c.channels?.kind }).select().single());
      bind(row.id);
    };
  },
  newOrder() {
    const c = IB.conv;
    PAGES.orders.edit(null);
    setTimeout(() => {
      const f = $('#of'); if (!f) return;
      const ch = { instagram: 'instagram', telegram: 'telegram', viber: 'viber', facebook: 'other' }[c.channels?.kind] || 'other';
      $('[name="channel"]', f).value = ch;
      if (c.clients?.phone) { $('#ocp').value = c.clients.phone; $('#ocp').dispatchEvent(new Event('change')); }
      $('#ocn').value = c.clients?.name || c.name || '';
      if (c.channels?.kind === 'instagram') $('#oci').value = c.username || '';
    }, 400);
  },
  toggleSide() { $('.inbox')?.classList.toggle('side-open'); },
  side(tab) { IB.side = tab; $('.inbox')?.classList.add('side-open'); this.drawSide(); },
  drawSide() {
    const el = $('#ibside'); if (!el) return;
    el.innerHTML = `<div class="tabs">${[['assistant', '✨ Помічник'], ['pay', '💳 Оплата IBAN']].map(([k, v]) => `<button class="${IB.side === k ? 'on' : ''}" onclick="PAGES.inbox.side('${k}')">${v}</button>`).join('')}<span class="sp"></span><button class="ib-close" onclick="PAGES.inbox.toggleSide()">✕</button></div><div id="ibsb"></div>`;
    const box = $('#ibsb');
    if (IB.side === 'pay') return payPanel(box, { onInsert: txt => { if (!$('#ibt')) return toast('Оберіть розмову', 'err'); $('#ibt').value = ($('#ibt').value ? $('#ibt').value + '\n\n' : '') + txt; $('.inbox').classList.remove('side-open'); } });
    box.innerHTML = `<div class="grid">
      <button onclick="PAGES.inbox.triage(this)">🔥 Що терміново? Розібрати вхідні</button>
      <div id="ibtri"></div>
      ${IB.conv ? `<div class="card" style="padding:10px"><div class="small muted">Чернетка для «${esc(IB.conv.name || 'клієнта')}»</div>
        <input id="ibhint" placeholder="Побажання: напр. запропонуй 25 троянд до 3000 грн" style="width:100%;margin:6px 0">
        <button class="p" onclick="PAGES.inbox.draft($('#ibhint').value)">✨ Написати відповідь</button></div>` : ''}
      <div class="ai-log" id="ailog">${IB.aiLog.map(l => `<div class="msg ${l.r === 'u' ? 'out' : 'in'}"><div class="bubble">${esc(l.t).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>
      <div class="row"><input id="aiq" class="sp" placeholder="Спитати помічника…" onkeydown="if(event.key==='Enter')PAGES.inbox.ask()"><button onclick="PAGES.inbox.ask()">➤</button></div>
      <div class="small muted">Напр.: «які замовлення сьогодні ще не оплачені?», «чим замінити півонії в букеті?», «перепиши відповідь ввічливіше».</div></div>`;
  },
  async triage(btn) {
    btn.disabled = true; $('#ibtri').innerHTML = '<div class="muted small">Помічник читає переписки…</div>';
    const { data, error } = await fn('assistant', { action: 'triage' });
    btn.disabled = false;
    if (error) { $('#ibtri').innerHTML = `<div class="small" style="color:var(--err)">${esc(error)}</div>`; return; }
    $('#ibtri').innerHTML = `<div class="small" style="margin-bottom:6px">${esc(data.summary || '')}</div>` + (data.items || []).map(it => {
      const c = IB.list.find(x => x.id === it.id);
      return `<div class="ib-item ${it.urgent ? 'urg' : ''}" onclick="PAGES.inbox.open('${it.id}')"><b>${it.urgent ? '🔥 ' : ''}${esc(c?.name || 'Клієнт')}</b><div class="small">${esc(it.reason || '')}</div><div class="small muted">→ ${esc(it.next || '')}</div></div>`;
    }).join('');
    this.loadList(); Notify.refresh();
  },
  async ask() {
    const qn = $('#aiq').value.trim(); if (!qn) return;
    IB.aiLog.push({ r: 'u', t: qn }); IB.aiLog.push({ r: 'a', t: '…' }); this.drawSide();
    const { data, error } = await fn('assistant', { action: 'ask', question: qn, conversation_id: IB.conv?.id });
    IB.aiLog[IB.aiLog.length - 1].t = error ? '⚠️ ' + error : data.text;
    this.drawSide(); const l = $('#ailog'); if (l) l.scrollTop = l.scrollHeight;
  },
};

/* ---------- Налаштування: канали і помічник ---------- */
PAGES.channelsSettings = async box => {
  const rows = await q(sb.from('channels').select('*').order('created_at'));
  const a = S.settings.assistant || {};
  box.innerHTML = `<div class="card"><h3>Канали переписок</h3><div class="tw"><table><tr><th>Канал</th><th>Бренд</th><th>Акаунт</th><th>Стан</th><th></th></tr>
    ${rows.map(c => `<tr><td>${KIND_ICON[c.kind]} ${esc(c.name)}</td><td>${esc(c.brand || '')}</td><td>${esc(c.username || '')}</td><td>${c.connected_at ? '<span class="tag">підключено</span>' : '<span class="tag w">не підключено</span>'}${c.last_error ? `<div class="small" style="color:var(--err)">${esc(c.last_error)}</div>` : ''}</td>
      <td><button class="s" onclick="PAGES.channelsConnect('${c.id}')">Підключити</button> <button class="s d" onclick="PAGES.channelsDelete('${c.id}')">✕</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Ще немає каналів</td></tr>'}</table></div>
    <div class="row" style="margin-top:10px"><button onclick="PAGES.channelsAdd('instagram')">+ Instagram</button><button onclick="PAGES.channelsAdd('telegram')">+ Telegram-бот</button><button onclick="PAGES.channelsAdd('viber')">+ Viber-бот</button><button onclick="PAGES.channelsAdd('facebook')">+ Facebook</button></div></div>
    <div class="card" style="margin-top:12px"><h3>Помічник Claude</h3>
      <label class="f">«Терміново», якщо клієнт чекає відповіді довше, хв<input id="asm" type="number" value="${esc(a.urgent_minutes ?? 10)}" style="max-width:120px"></label>
      <label class="f" style="margin-top:8px">Інструкція для помічника (стиль відповідей, правила магазину)<textarea id="asp" style="min-height:160px">${esc(a.prompt || '')}</textarea></label>
      <button class="p" style="margin-top:8px" onclick="PAGES.settings.saveSetting('assistant',{...S.settings.assistant,urgent_minutes:num($('#asm').value)||10,prompt:$('#asp').value})">Зберегти</button>
      <p class="small muted">Помічнику потрібен ключ Anthropic API (console.anthropic.com → API Keys). Власник додає його в Supabase → Edge Functions → Secrets як <b>ANTHROPIC_API_KEY</b>. Ключ ніколи не потрапляє в браузер.</p></div>`;
};
PAGES.channelsAdd = kind => {
  const def = { instagram: 'Instagram', telegram: 'Telegram', viber: 'Viber', facebook: 'Facebook' }[kind];
  const brands = (S.settings.payment_sites || []).map(s => s.label);
  const m = modal(`Новий канал: ${def}`, `<div class="form"><label class="f">Бренд<select id="chb">${brands.map(b => `<option>${esc(b)}</option>`).join('')}<option>Second Flowers</option></select></label>
    <label class="f">Назва<input id="chn" value="${def} ${esc(brands[0] || '')}"></label></div><button class="p" style="margin-top:10px" id="chs">Створити</button>`);
  $('#chb', m.el).onchange = e => $('#chn', m.el).value = `${def} ${e.target.value}`;
  $('#chs', m.el).onclick = async () => {
    const row = await q(sb.from('channels').insert({ kind, name: $('#chn', m.el).value, brand: $('#chb', m.el).value, shop_id: S.shop || null }).select().single());
    m.close(); PAGES.channelsConnect(row.id);
  };
};
PAGES.channelsDelete = async id => { if (await confirmBox('Видалити канал разом з його перепискою в CRM?')) { await q(sb.from('channels').delete().eq('id', id)); route(); } };
PAGES.channelsConnect = async id => {
  const c = (await q(sb.from('channels').select('*').eq('id', id).single()));
  const help = {
    telegram: `<ol class="small"><li>Відкрийте в Telegram <b>@BotFather</b> → /newbot → придумайте назву (напр. «White Flo Kyiv»).</li><li>Скопіюйте токен, який він видасть, і вставте нижче.</li><li>Клієнти пишуть боту — повідомлення з'являються тут. (Можна підключити бота до бізнес-акаунта Telegram: Налаштування → Telegram для бізнесу → Чат-боти.)</li></ol>`,
    viber: `<ol class="small"><li>Створіть бота на <b>partners.viber.com</b> (Create Bot Account).</li><li>Скопіюйте «Token» і вставте нижче.</li></ol>`,
    instagram: `<ol class="small"><li>Відкрийте <a href="https://business.facebook.com/latest/settings/system_users" target="_blank">Meta Business Suite → Налаштування → Системні користувачі</a> (компанія WHITE FLO).</li><li>Оберіть <b>WhiteFloDirectBot</b> → «Призначити об'єкти»: додайте <b>сторінки</b> Facebook і <b>акаунти Instagram</b> White Flo та Broom Room (повний доступ).</li><li>«Створити маркер» → застосунок <b>Flowers Direct Agent</b> → термін «Ніколи» → дозволи: instagram_basic, instagram_manage_messages, pages_show_list, pages_manage_metadata, pages_messaging, business_management.</li><li>Скопіюйте маркер і вставте нижче. Для другого акаунта Instagram вставляти ще раз не треба — залиште поле порожнім.</li></ol><p class="small muted">Нові повідомлення CRM забирає сама раз на хвилину.</p>`,
    facebook: `<ol class="small"><li>У тому ж застосунку Meta додайте продукт Messenger, згенеруйте токен сторінки.</li><li>Вебхук — та сама адреса і код, що й для Instagram (з'являться після підключення).</li></ol>`,
  }[c.kind];
  const m = modal(`Підключити: ${c.name}`, `${help}<label class="f">Токен<input id="cht" type="password" autocomplete="off" placeholder="${c.connected_at ? 'вже збережено — залиште порожнім, щоб перепідключити' : 'вставте токен'}"></label>
    <button class="p" style="margin-top:10px" id="chc">Підключити</button><div id="chr" style="margin-top:10px"></div>`);
  $('#chc', m.el).onclick = async e => {
    e.target.disabled = true;
    const { data, error } = await fn('inbox-send', { action: 'connect', channel_id: id, token: $('#cht', m.el).value });
    e.target.disabled = false;
    if (error) { $('#chr', m.el).innerHTML = `<div style="color:var(--err)">${esc(error)}</div>`; return; }
    if (data.choose) {
      $('#chr', m.el).innerHTML = `<p>Який акаунт підключити до «${esc(c.name)}»?</p>` + data.choose.map(a => `<button class="s" data-acc="${esc(a.id)}" style="margin:3px">${a.ig ? '📸 @' + esc(a.ig) : '📘'} · ${esc(a.page)}</button>`).join('');
      $$('[data-acc]', m.el).forEach(b => b.onclick = async () => {
        b.disabled = true;
        const r2 = await fn('inbox-send', { action: 'connect', channel_id: id, account_id: b.dataset.acc });
        $('#chr', m.el).innerHTML = r2.error ? `<div style="color:var(--err)">${esc(r2.error)}</div>` : `<div class="tag">✓ Підключено ${esc(r2.data.username || '')}</div><p class="small muted">Перші повідомлення з'являться в «Переписках» протягом хвилини.</p>`;
      });
      return;
    }
    $('#chr', m.el).innerHTML = `<div class="tag">✓ Підключено ${esc(data.username || '')}</div>` + (['instagram', 'facebook'].includes(c.kind) ? '<p class="small muted">Перші повідомлення з’являться в «Переписках» протягом хвилини.</p>' : '');
  };
};
