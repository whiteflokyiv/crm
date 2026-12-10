/* ===== Ядро: Supabase, стан, утиліти, роутер ===== */
'use strict';
const CFG = window.CRM_CONFIG;
const sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
const S = { user: null, profile: null, shops: [], entities: [], cats: [], products: [], staff: [], suppliers: [], settings: {}, shop: localStorage.getItem('crm_shop') || '' };
const App = {};
const PAGES = {};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.').replace(/\s/g, '')); return isNaN(n) ? 0 : n; };
const r2 = n => Math.round((+n || 0) * 100) / 100;
const money = n => r2(n).toLocaleString('uk-UA', { maximumFractionDigits: 2 }) + ' ₴';
const qtyf = n => (+n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 3 });
const localDate = (d = new Date()) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return localDate(d); };
const dt = s => s ? new Date(s).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const dd = s => s ? new Date(s + (s.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '';
const shopName = id => S.shops.find(s => s.id === id)?.name || '—';
const prod = id => S.products.find(p => p.id === id);
const staffName = id => S.staff.find(s => s.id === id)?.full_name || '';
const isOwner = () => ['owner', 'admin'].includes(S.profile?.role);
const opt = (list, val, label = 'name', empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') +
  list.map(x => `<option value="${esc(x.id)}" ${x.id === val ? 'selected' : ''}>${esc(x[label])}</option>`).join('');
const optKV = (obj, val) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${esc(v)}</option>`).join('');

const KIND = { flower: 'Квіти', decor: 'Декор', packaging: 'Пакування', pot: 'Вазони', service: 'Послуги', gift: 'Подарунки', other: 'Інше' };
const PAY = { cash: 'Готівка', card: 'Картка', iban: 'IBAN', terminal: 'Термінал', mixed: 'Змішана', other: 'Інше' };
const CHANNEL = { instagram: 'Instagram', viber: 'Viber', telegram: 'Telegram', phone: 'Телефон', offline: 'Офлайн', site: 'Сайт', second_flowers: 'Second Flowers', other: 'Інше' };
const OSTATUS = { new: 'Новий', confirmed: 'Підтверджено', assembling: 'Збирається', ready: 'Готовий', delivering: 'Доставляється', done: 'Виконано', cancelled: 'Скасовано' };
const OSTATUS_TAG = { new: 'w', confirmed: '', assembling: '', ready: '', delivering: 'w', done: 'g', cancelled: 'e' };
const ROLE = { owner: 'Власник', admin: 'Адміністратор', florist: 'Флорист', courier: "Кур'єр" };

function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 5000 : 2500);
}
async function q(p) {
  const { data, error } = await p;
  if (error) { toast(error.message, 'err'); throw error; }
  return data;
}
function modal(title, body, { wide = false, onClose } = {}) {
  const bg = document.createElement('div'); bg.className = 'mb';
  bg.innerHTML = `<div class="m ${wide ? 'wide' : ''}"><div class="mh"><h2>${esc(title)}</h2><button class="s" data-x>✕</button></div><div class="mbody">${body}</div></div>`;
  const close = () => { bg.remove(); onClose && onClose(); };
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  $('[data-x]', bg).onclick = close;
  document.body.appendChild(bg);
  return { el: $('.mbody', bg), close };
}
function confirmBox(text) { return Promise.resolve(window.confirm(text)); }
function formData(root) {
  const o = {};
  $$('[name]', root).forEach(i => { o[i.name] = i.type === 'checkbox' ? i.checked : i.value.trim(); });
  return o;
}
function downloadCSV(name, rows) {
  const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click();
}
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Скопійовано'); } catch { prompt('Скопіюйте:', text); } }
async function uploadPhoto(file, folder) {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await q(sb.storage.from('photos').upload(path, file, { upsert: false }));
  return sb.storage.from('photos').getPublicUrl(path).data.publicUrl;
}

/* ---- Вибір товару з пошуком (для приходу, списання, букетів…) ---- */
class LineEditor {
  constructor(root, { cols = ['qty'], shop = null, kinds = null, onChange } = {}) {
    Object.assign(this, { root, cols, shop, kinds, onChange, lines: [], stock: {} });
    this.root.innerHTML = `
      <div class="row"><input class="sp le-s" placeholder="Пошук товару (назва, артикул)…" list="le-dl-${this.uid = Math.random().toString(36).slice(2, 7)}">
      <datalist id="le-dl-${this.uid}"></datalist><button class="s le-new">+ Новий товар</button></div>
      <div class="tw"><table class="lines" style="margin-top:8px"><thead><tr><th>Товар</th>${cols.map(c => `<th>${LineEditor.T[c]}</th>`).join('')}<th></th></tr></thead><tbody></tbody></table></div>`;
    this.fillList();
    const inp = $('.le-s', root);
    inp.addEventListener('change', () => {
      const p = S.products.find(x => LineEditor.label(x) === inp.value);
      if (p) { this.add(p); inp.value = ''; }
    });
    $('.le-new', root).onclick = () => PAGES.products.edit(null, p => { this.fillList(); this.add(p); });
    this.loadStock();
  }
  static label(p) { return `${p.name}${p.sku ? ' · ' + p.sku : ''}`; }
  fillList() {
    $(`#le-dl-${this.uid}`, this.root).innerHTML = S.products.filter(p => p.is_active && (!this.kinds || this.kinds.includes(p.kind)))
      .map(p => `<option value="${esc(LineEditor.label(p))}">`).join('');
  }
  async loadStock() {
    if (!this.shop) return;
    const rows = await q(sb.from('stock').select('product_id,qty').eq('shop_id', this.shop));
    this.stock = Object.fromEntries(rows.map(r => [r.product_id, +r.qty])); this.render();
  }
  add(p) {
    const ex = this.lines.find(l => l.product_id === p.id);
    if (ex) ex.qty = num(ex.qty) + 1;
    else this.lines.push({ product_id: p.id, name: p.name, qty: 1, unit_cost: p.cost_price, sale_price: p.sale_price, actual_qty: this.stock[p.id] ?? 0 });
    this.render();
  }
  render() {
    const tb = $('tbody', this.root);
    tb.innerHTML = this.lines.map((l, i) => `<tr><td>${esc(l.name)}${this.shop ? `<div class="small muted">на складі: ${qtyf(this.stock[l.product_id] ?? 0)}</div>` : ''}</td>
      ${this.cols.map(c => `<td><input type="number" step="any" data-i="${i}" data-c="${c}" value="${esc(l[c])}"></td>`).join('')}
      <td><button class="s d" data-del="${i}">✕</button></td></tr>`).join('') || `<tr><td colspan="9" class="muted">Додайте товари через пошук</td></tr>`;
    $$('input[data-i]', tb).forEach(i => i.oninput = () => { this.lines[i.dataset.i][i.dataset.c] = i.value; this.onChange && this.onChange(); });
    $$('[data-del]', tb).forEach(b => b.onclick = () => { this.lines.splice(+b.dataset.del, 1); this.render(); });
    this.onChange && this.onChange();
  }
  items() { return this.lines.map(l => { const o = { product_id: l.product_id }; this.cols.forEach(c => o[c] = num(l[c])); return o; }).filter(o => this.cols.includes('actual_qty') || o.qty > 0); }
}
LineEditor.T = { qty: 'К-сть', unit_cost: 'Ціна закупки', sale_price: 'Ціна продажу', actual_qty: 'Фактично', price: 'Ціна' };

/* ---- Завантаження довідників ---- */
async function loadRefs() {
  const [shops, ents, cats, prods, staff, sup, sets] = await Promise.all([
    q(sb.from('shops').select('*').order('name')),
    q(sb.from('legal_entities').select('id,shop_id,name,tax_id,iban,bank,is_default,pay_code').order('name')),
    q(sb.from('categories').select('*').order('sort')),
    q(sb.from('products').select('*').order('name')),
    q(sb.from('profiles').select('*').order('full_name')),
    q(sb.from('suppliers').select('*').order('name')),
    q(sb.from('settings').select('*')),
  ]);
  Object.assign(S, { shops, entities: ents, cats, products: prods, staff, suppliers: sup });
  S.settings = Object.fromEntries(sets.map(s => [s.key, s.value]));
  if (!S.shops.find(s => s.id === S.shop)) S.shop = S.profile.shop_id || S.shops[0]?.id || '';
}
App.reloadProducts = async () => { S.products = await q(sb.from('products').select('*').order('name')); };
App.setShop = id => { S.shop = id; localStorage.setItem('crm_shop', id); route(); };

/* ---- Розмітка ---- */
const NAV = [
  ['', '🏠', 'Головна', 'all'], ['inbox', '💬', 'Переписки', 'sell'], ['pos', '🧾', 'Каса', 'sell'], ['orders', '📅', 'Замовлення', 'all'], ['bouquets', '💐', 'Букети', 'sell'],
  ['stock', '📦', 'Склад', 'sell'], ['products', '🌹', 'Товари', 'sell'], ['clients', '👥', 'Клієнти', 'sell'],
  ['finance', '💰', 'Фінанси', 'sell'], ['analytics', '📊', 'Аналітика', 'sell'], ['marketing', '📣', 'Маркетинг', 'sell'],
  ['import', '⬆️', 'Імпорт', 'owner'], ['settings', '⚙️', 'Налаштування', 'owner'],
];
function navAllowed(n) {
  const r = S.profile.role;
  if (n[3] === 'owner') return isOwner();
  if (r === 'courier') return n[3] === 'all';
  return true;
}
function shell() {
  const cur = location.hash.replace(/^#\/?/, '').split('/')[0];
  const nav = NAV.filter(navAllowed);
  const shopSel = `<select class="shopsel" onchange="App.setShop(this.value)">${opt(S.shops, S.shop)}</select>`;
  $('#root').innerHTML = `<div class="layout">
    <nav class="side"><div class="brand">🌷 ${esc(CFG.APP_NAME)}</div>${shopSel}
      ${nav.map(n => `<a href="#/${n[0]}" class="${cur === n[0] ? 'on' : ''}">${n[1]} ${n[2]}</a>`).join('')}
      <div class="me">${esc(S.profile.full_name)} · ${ROLE[S.profile.role]}<br><a href="#" onclick="App.logout();return false" style="padding:4px 0">Вийти</a></div></nav>
    <main><div class="topbar">${shopSel}<button class="s" onclick="App.menu()">☰</button></div><div id="page"></div></main>
    <nav class="bottom">${nav.filter(n => ['', 'inbox', 'pos', 'orders', 'clients'].includes(n[0])).map(n => `<a href="#/${n[0]}" class="${cur === n[0] ? 'on' : ''}"><span>${n[1]}</span>${n[2]}</a>`).join('')}
      <a href="#" onclick="App.menu();return false"><span>☰</span>Ще</a></nav></div>`;
}
App.menu = () => {
  const m = modal('Меню', NAV.filter(navAllowed).map(n => `<a class="btn" style="margin:4px;width:calc(50% - 8px)" href="#/${n[0]}">${n[1]} ${n[2]}</a>`).join('') +
    `<div style="margin-top:12px"><button onclick="App.logout()">Вийти</button></div>`);
  $$('a', m.el).forEach(a => a.addEventListener('click', m.close));
};
App.logout = async () => { await sb.auth.signOut(); location.hash = ''; location.reload(); };

async function route() {
  if (!S.profile) return;
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  const n = NAV.find(x => x[0] === name);
  if (n && !navAllowed(n)) { location.hash = '#/'; return; }
  shell();
  const page = PAGES[name || 'dashboard'] || PAGES.dashboard;
  const el = $('#page');
  try { await page.render(el, ...args); } catch (e) { console.error(e); el.innerHTML += `<div class="card" style="color:var(--err)">Помилка: ${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', route);

/* ---- Вхід ---- */
function renderLogin(msg = '') {
  $('#root').innerHTML = `<div class="login card"><h1>🌷 ${esc(CFG.APP_NAME)}</h1>
    <div class="tabs"><button class="on" data-t="in">Вхід</button><button data-t="up">Реєстрація</button></div>
    <form id="lf" class="grid" method="get" action="">
      <label class="f up" style="display:none">Ім'я<input name="full_name"></label>
      <label class="f">Email<input name="email" type="email" required autocomplete="username" id="email"></label>
      <label class="f">Пароль<input name="password" type="password" required minlength="6" autocomplete="current-password" id="password"></label>
      <button class="p">Увійти</button><a href="#" id="fp" class="small">Забули пароль?</a><div class="small muted">${esc(msg)}</div></form></div>`;
  let mode = 'in';
  $$('.tabs button').forEach(b => b.onclick = () => {
    mode = b.dataset.t; $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    $('.up').style.display = mode === 'up' ? '' : 'none'; $('#lf button').textContent = mode === 'up' ? 'Зареєструватися' : 'Увійти';
  });
  $('#fp').onclick = async e => {
    e.preventDefault();
    const email = $('#lf [name=email]').value.trim();
    if (!email) return toast('Спочатку впишіть email', 'err');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) return toast(error.message, 'err');
    renderLogin(`Лист для зміни пароля надіслано на ${email}. Відкрийте посилання з листа (перевірте «Спам»).`);
  };
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const f = formData(e.target);
    const r = mode === 'in' ? await sb.auth.signInWithPassword({ email: f.email, password: f.password })
      : await sb.auth.signUp({ email: f.email, password: f.password, options: { data: { full_name: f.full_name } } });
    if (r.error) return toast(r.error.message, 'err');
    if (mode === 'up' && !r.data.session) return renderLogin('Підтвердіть email з листа, потім увійдіть.');
    boot();
  };
}

function renderNewPassword() {
  $('#root').innerHTML = `<div class="login card"><h1>Новий пароль</h1><form id="np" class="grid">
    <label class="f">Новий пароль<input name="p1" type="password" required minlength="6" autocomplete="new-password"></label>
    <label class="f">Ще раз<input name="p2" type="password" required minlength="6" autocomplete="new-password"></label>
    <button class="p">Зберегти пароль</button></form></div>`;
  $('#np').onsubmit = async e => {
    e.preventDefault(); const f = formData(e.target);
    if (f.p1 !== f.p2) return toast('Паролі не збігаються', 'err');
    const { error } = await sb.auth.updateUser({ password: f.p1 });
    if (error) return toast(error.message, 'err');
    toast('Пароль змінено'); App.recovering = false; history.replaceState(null, '', location.pathname); boot();
  };
}
async function boot() {
  if (App.recovering) return renderNewPassword();
  // Якщо форму входу відправив браузер/менеджер паролів напряму (дані опинились в адресі) — одразу прибираємо їх з адреси і входимо
  const qp = new URLSearchParams(location.search);
  if (qp.get('email') && qp.get('password')) {
    const email = qp.get('email'), password = qp.get('password');
    history.replaceState(null, '', location.pathname + location.hash);
    const r = await sb.auth.signInWithPassword({ email, password });
    if (r.error) return renderLogin('Невірний email або пароль');
  }
  const { data: { session } } = await sb.auth.getSession();
  if (App.recovering) return renderNewPassword();
  if (location.search || /access_token|type=recovery/.test(location.hash)) history.replaceState(null, '', location.pathname + (/access_token/.test(location.hash) ? '' : location.hash));
  if (!session) return renderLogin();
  S.user = session.user;
  const { data: prof } = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
  if (!prof || !prof.active) {
    $('#root').innerHTML = `<div class="login card"><h1>Очікує підтвердження</h1><p>Власник має активувати ваш акаунт у Налаштуваннях → Персонал.</p><button onclick="App.logout()">Вийти</button></div>`;
    return;
  }
  S.profile = prof;
  await loadRefs();
  if (!S.shops.length && isOwner()) { location.hash = '#/settings'; }
  await route();
  Notify.start();
}

/* ===== Головна ===== */
PAGES.dashboard = {
  async render(el) {
    const t = localDate(), tm = addDays(t, 1);
    el.innerHTML = `<h1>Сьогодні, ${new Date().toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })}</h1><div id="d"></div>`;
    const courier = S.profile.role === 'courier';
    const [orders, sales, low, dates] = await Promise.all([
      q(sb.from('orders').select('*').in('due_date', [t, tm]).neq('status', 'cancelled').order('due_time')),
      courier ? [] : q(sb.from('sales').select('total,cost_total,shop_id,payment_method').eq('status', 'completed').gte('created_at', t + 'T00:00:00').lt('created_at', tm + 'T00:00:00')),
      courier ? [] : q(sb.rpc('restock', { p_days: 14, p_cover_days: 3, p_shop: S.shop || null })),
      courier ? [] : q(sb.from('client_dates').select('*, clients(name,phone)')),
    ]);
    const rev = sales.reduce((a, s) => a + +s.total, 0);
    const upcoming = dates.map(d => ({ ...d, next: nextOccurrence(d.date) })).filter(d => d.next <= addDays(t, 7)).sort((a, b) => a.next.localeCompare(b.next));
    const ol = list => list.length ? `<table>${list.map(o => `<tr class="click" onclick="PAGES.orders.open('${o.id}')"><td>${esc(o.due_time || '—')}</td><td>№${o.number} ${esc(o.recipient_name || '')}<div class="small muted">${esc(o.address || (o.delivery_type === 'pickup' ? 'Самовивіз' : ''))}</div></td><td><span class="tag ${OSTATUS_TAG[o.status]}">${OSTATUS[o.status]}</span></td></tr>`).join('')}</table>` : '<div class="muted">Немає</div>';
    $('#d', el).innerHTML = `
      ${courier ? '' : `<div class="grid g4">
        <div class="card kpi"><div class="v">${money(rev)}</div><div class="l">Виручка сьогодні</div></div>
        <div class="card kpi"><div class="v">${sales.length}</div><div class="l">Чеків</div></div>
        <div class="card kpi"><div class="v">${money(sales.length ? rev / sales.length : 0)}</div><div class="l">Середній чек</div></div>
        <div class="card kpi"><div class="v">${orders.filter(o => o.due_date === t).length} / ${orders.filter(o => o.due_date === tm).length}</div><div class="l">Замовлень сьогодні / завтра</div></div></div>`}
      <div class="grid g2" style="margin-top:12px">
        <div class="card"><h3>Замовлення на сьогодні</h3>${ol(orders.filter(o => o.due_date === t))}</div>
        <div class="card"><h3>Замовлення на завтра</h3>${ol(orders.filter(o => o.due_date === tm))}</div>
        ${courier ? '' : `<div class="card"><h3>Закінчується (вистачить &lt; 3 днів)</h3>${low.filter(r => +r.suggest > 0).slice(0, 12).map(r => `<div class="row"><span class="sp">${esc(r.name)}</span><span class="muted small">є ${qtyf(r.stock)}</span><b>+${qtyf(r.suggest)}</b></div>`).join('') || '<div class="muted">Все в нормі</div>'}
          <div style="margin-top:8px"><a href="#/analytics/restock">Що докупити →</a></div></div>
        <div class="card"><h3>Важливі дати клієнтів (7 днів)</h3>${upcoming.map(d => `<div class="row"><span class="sp">${esc(d.clients?.name || '')} — ${esc(d.title)}</span><span class="small">${dd(d.next)}</span><a class="small" href="tel:${esc(d.clients?.phone)}">📞</a></div>`).join('') || '<div class="muted">Немає</div>'}</div>`}
      </div>`;
  }
};
function nextOccurrence(iso) {
  const t = localDate(); const y = +t.slice(0, 4);
  let n = `${y}-${iso.slice(5)}`; if (n < t) n = `${y + 1}-${iso.slice(5)}`; return n;
}

/* ===== Налаштування ===== */
PAGES.settings = {
  tab: 'shops',
  async render(el) {
    const tabs = { shops: 'Магазини', entities: 'ФОП / реквізити', staff: 'Персонал', channels: 'Переписки і помічник', suppliers: 'Постачальники', store: 'Онлайн-вітрина', other: 'Інше' };
    el.innerHTML = `<h1>Налаштування</h1><div class="tabs">${Object.entries(tabs).map(([k, v]) => `<button class="${this.tab === k ? 'on' : ''}" onclick="PAGES.settings.tab='${k}';route()">${v}</button>`).join('')}</div><div id="st"></div>`;
    const box = $('#st', el);
    await loadRefs();
    if (this.tab === 'channels') return PAGES.channelsSettings(box);
    if (this.tab === 'shops') {
      box.innerHTML = `<div class="card"><table><tr><th>Назва</th><th>Адреса</th><th>Телефон</th><th>Instagram</th><th></th></tr>
        ${S.shops.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.address)}</td><td>${esc(s.phone)}</td><td>${esc(s.instagram)}</td><td><button class="s" onclick="PAGES.settings.editRow('shops','${s.id}')">✎</button></td></tr>`).join('')}</table>
        <button class="p" style="margin-top:10px" onclick="PAGES.settings.editRow('shops')">+ Магазин</button></div>`;
    }
    if (this.tab === 'entities') {
      box.innerHTML = `<div class="card"><p class="small muted">ФОП використовуються для чеків, рахунків і посилань на оплату IBAN (стандарт НБУ).</p><table><tr><th>ФОП</th><th>ІПН</th><th>IBAN</th><th>Магазин</th><th></th></tr>
        ${S.entities.map(s => `<tr><td>${esc(s.name)}${s.is_default ? ' <span class="tag">основний</span>' : ''}</td><td>${esc(s.tax_id)}</td><td class="small">${esc(s.iban)}</td><td>${esc(shopName(s.shop_id))}</td><td><button class="s" onclick="PAGES.settings.editRow('legal_entities','${s.id}')">✎</button></td></tr>`).join('')}</table>
        <button class="p" style="margin-top:10px" onclick="PAGES.settings.editRow('legal_entities')">+ ФОП</button></div>`;
    }
    if (this.tab === 'suppliers') {
      box.innerHTML = `<div class="card"><table><tr><th>Назва</th><th>Країна</th><th>Телефон</th><th>Дні замовлення</th><th></th></tr>
        ${S.suppliers.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.country)}</td><td>${esc(s.phone)}</td><td>${esc(s.order_days)}</td><td><button class="s" onclick="PAGES.settings.editRow('suppliers','${s.id}')">✎</button></td></tr>`).join('')}</table>
        <button class="p" style="margin-top:10px" onclick="PAGES.settings.editRow('suppliers')">+ Постачальник</button></div>`;
    }
    if (this.tab === 'staff') {
      box.innerHTML = `<div class="card"><p class="small muted">Співробітники реєструються самі на сторінці входу, потім ви їх активуєте тут.</p><div class="tw"><table><tr><th>Ім'я</th><th>Email</th><th>Роль</th><th>Магазин</th><th>Активний</th></tr>
        ${S.staff.map(s => `<tr><td><input value="${esc(s.full_name)}" onchange="PAGES.settings.staff('${s.id}','full_name',this.value)"></td><td class="small">${esc(s.email)}</td>
          <td><select onchange="PAGES.settings.staff('${s.id}','role',this.value)" ${s.id === S.user.id ? 'disabled' : ''}>${optKV(ROLE, s.role)}</select></td>
          <td><select onchange="PAGES.settings.staff('${s.id}','shop_id',this.value||null)">${opt(S.shops, s.shop_id, 'name', 'Усі')}</select></td>
          <td><input type="checkbox" ${s.active ? 'checked' : ''} ${s.id === S.user.id ? 'disabled' : ''} onchange="PAGES.settings.staff('${s.id}','active',this.checked)"></td></tr>`).join('')}</table></div></div>`;
    }
    if (this.tab === 'store') {
      const st = S.settings.store || {};
      box.innerHTML = `<div class="card"><form id="sf" class="form">
        <label class="f">Заголовок вітрини<input name="title" value="${esc(st.title)}"></label>
        <label class="f">Магазин для замовлень<select name="shop_id">${opt(S.shops, st.shop_id)}</select></label>
        <label class="f">Вартість доставки, ₴<input name="delivery_fee" type="number" value="${esc(st.delivery_fee)}"></label>
        <label class="f">Телефон<input name="phone" value="${esc(st.phone)}"></label>
        <label class="f">Примітка (графік доставки)<input name="note" value="${esc(st.note)}"></label>
        <label class="f">Instagram<input name="instagram" value="${esc(st.instagram)}"></label>
        </form><button class="p" style="margin-top:10px" id="ss">Зберегти</button>
        <p class="small muted">Вітрина: файл <b>store.html</b> поруч із CRM. На ній видно товари з позначкою «На вітрині» та готові букети з позначкою «На сайті». Замовлення падають у розділ Замовлення з каналом «Сайт».</p></div>`;
      $('#ss').onclick = async () => { const f = formData($('#sf')); f.delivery_fee = num(f.delivery_fee); await PAGES.settings.saveSetting('store', f); };
    }
    if (this.tab === 'other') {
      const l = S.settings.loyalty || {}, c = S.settings.company || {};
      const ecs = await q(sb.from('expense_categories').select('*').order('name'));
      box.innerHTML = `<div class="grid g2"><div class="card"><h3>Програма лояльності</h3><div class="form">
        <label class="f">Нарахування бонусів, % від чеку<input id="la" type="number" step="0.1" value="${esc(l.accrual_pct ?? 0)}"></label>
        <label class="f">Макс. оплата бонусами, % чеку<input id="lm" type="number" value="${esc(l.max_pay_pct ?? 30)}"></label></div>
        <button class="p" style="margin-top:10px" onclick="PAGES.settings.saveSetting('loyalty',{accrual_pct:num($('#la').value),max_pay_pct:num($('#lm').value)})">Зберегти</button></div>
        <div class="card"><h3>Призначення платежу (IBAN)</h3><input id="pp" style="width:100%" value="${esc(c.payment_purpose)}">
        <button class="p" style="margin-top:10px" onclick="PAGES.settings.saveSetting('company',{...S.settings.company,payment_purpose:$('#pp').value})">Зберегти</button></div>
        <div class="card"><h3>Категорії товарів</h3>${S.cats.map(c => `<div class="row"><span class="sp">${esc(c.name)}</span><span class="small muted">${KIND[c.kind]}</span></div>`).join('')}
        <div class="row" style="margin-top:8px"><input id="nc" placeholder="Нова категорія" class="sp"><select id="nck">${optKV(KIND, 'flower')}</select><button onclick="PAGES.settings.addCat()">+</button></div></div>
        <div class="card"><h3>Категорії витрат</h3>${ecs.map(c => `<div>${esc(c.name)}</div>`).join('')}
        <div class="row" style="margin-top:8px"><input id="ne" placeholder="Нова категорія" class="sp"><button onclick="PAGES.settings.addExpCat()">+</button></div></div></div>`;
    }
  },
  FIELDS: {
    shops: [['name', 'Назва'], ['address', 'Адреса'], ['phone', 'Телефон'], ['instagram', 'Instagram'], ['work_hours', 'Графік']],
    legal_entities: [['name', 'Назва (ФОП Прізвище Ім\'я По батькові)'], ['tax_id', 'ІПН / ЄДРПОУ'], ['iban', 'IBAN'], ['bank', 'Банк'], ['pay_code', 'Літера для коротких посилань (y / k)'], ['shop_id', 'Магазин', 'shop'], ['is_default', 'Основний для магазину', 'bool'], ['checkbox_license_key', 'Checkbox: ключ ліцензії каси (необов\'язково)', 'secret'], ['checkbox_pin', 'Checkbox: PIN касира', 'secret']],
    suppliers: [['name', 'Назва'], ['country', 'Країна'], ['phone', 'Телефон'], ['order_days', 'Дні замовлення / доставки'], ['notes', 'Нотатки']],
  },
  async editRow(table, id) {
    const row = id ? (table === 'shops' ? S.shops : table === 'suppliers' ? S.suppliers : S.entities).find(x => x.id === id) : {};
    const m = modal(id ? 'Редагувати' : 'Додати', `<form class="form">${this.FIELDS[table].map(([k, l, t]) =>
      t === 'shop' ? `<label class="f">${l}<select name="${k}">${opt(S.shops, row[k], 'name', '—')}</select></label>` :
      t === 'bool' ? `<label class="f"><span><input type="checkbox" name="${k}" ${row[k] ? 'checked' : ''}> ${l}</span></label>` :
      t === 'secret' ? `<label class="f">${l}<input name="${k}" placeholder="${id ? 'не змінювати — залиште порожнім' : ''}"></label>` :
      `<label class="f">${l}<input name="${k}" value="${esc(row[k])}"></label>`).join('')}</form>
      <div class="row" style="margin-top:12px"><button class="p" id="sv">Зберегти</button>${id ? '<span class="sp"></span><button class="d" id="dl">Видалити</button>' : ''}</div>`);
    $('#sv', m.el).onclick = async () => {
      const f = formData(m.el);
      this.FIELDS[table].forEach(([k, , t]) => { if (t === 'secret' && !f[k]) delete f[k]; if (f[k] === '') f[k] = null; });
      if (f.iban) f.iban = f.iban.replace(/\s/g, '').toUpperCase();
      if (id) await q(sb.from(table).update(f).eq('id', id)); else await q(sb.from(table).insert(f));
      m.close(); toast('Збережено'); route();
    };
    if (id) $('#dl', m.el).onclick = async () => { if (await confirmBox('Видалити?')) { await q(sb.from(table).delete().eq('id', id)); m.close(); route(); } };
  },
  async staff(id, k, v) { await q(sb.from('profiles').update({ [k]: v }).eq('id', id)); toast('Збережено'); },
  async saveSetting(key, value) { await q(sb.from('settings').upsert({ key, value })); S.settings[key] = value; toast('Збережено'); },
  async addCat() { const n = $('#nc').value.trim(); if (!n) return; await q(sb.from('categories').insert({ name: n, kind: $('#nck').value })); route(); },
  async addExpCat() { const n = $('#ne').value.trim(); if (!n) return; await q(sb.from('expense_categories').insert({ name: n })); route(); },
};

document.addEventListener('DOMContentLoaded', () => {
  if (CFG.SUPABASE_URL.includes('YOUR-PROJECT')) { $('#root').innerHTML = '<div class="login card"><h1>Налаштування</h1><p>Впишіть адресу та ключ Supabase у файл <b>config.js</b>.</p></div>'; return; }
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT') renderLogin();
    if (ev === 'PASSWORD_RECOVERY') { App.recovering = true; renderNewPassword(); }
  });
  if (/type=recovery/.test(location.hash)) App.recovering = true;
  boot();
});
