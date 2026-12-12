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

// Реклама Meta: звідки курс гривні (функція meta-ads рахує курс на кожен день з витратами)
function rateNote(ads) {
  const s = ads.rate_sources || {}, parts = [];
  if (s.mono) parts.push(`Монобанк, продаж — ${s.mono} дн.`);
  if (s.mono_avg) parts.push(`середнє Монобанку з сусідніх днів — ${s.mono_avg} дн.`);
  if (s.interbank) parts.push(`міжбанк, продаж — ${s.interbank} дн.`);
  if (s.nbu) parts.push(`НБУ — ${s.nbu} дн.`);
  return `${parts.length ? parts.join(', ') : 'Монобанк, продаж'}; середній курс $ ${ads.rate_usd}`;
}
// Нові переписки в Instagram за період по брендах реклами (бренд → Instagram-акаунт каналу)
const AD_BRAND_IG = { 'White Flo': '@white.flo.kyiv', 'Broom Room': '@broom_room_flowers' };
async function adLeads(from, to) {
  try {
    const chs = (await sb.from('channels').select('id,username')).data || [];
    const next = new Date(to + 'T00:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
    const { data, error } = await sb.from('conversations').select('channel_id').gte('created_at', from + 'T00:00:00+02:00').lt('created_at', next.toISOString().slice(0, 10) + 'T00:00:00+02:00').limit(5000);
    if (error) return null;
    const out = {};
    for (const [brand, ig] of Object.entries(AD_BRAND_IG)) {
      const ch = chs.find(c => (c.username || '').toLowerCase() === ig);
      if (ch) out[brand] = data.filter(x => x.channel_id === ch.id).length;
    }
    return out;
  } catch { return null; }
}
const qtyf = n => (+n || 0).toLocaleString('uk-UA', { maximumFractionDigits: 3 });
const localDate = (d = new Date()) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return localDate(d); };
// початок доби за місцевим часом у вигляді, який однаково розуміє сервер у будь-якому часовому поясі
const dayStart = iso => new Date(iso + 'T00:00:00').toISOString();
const dt = s => s ? new Date(s).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const dd = s => s ? new Date(s + (s.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '';
const ago = t => { if (!t) return ''; const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'щойно' : m < 60 ? m + ' хв' : m < 1440 ? Math.round(m / 60) + ' год' : dd(String(t).slice(0, 10)); };
const shopName = id => S.shops.find(s => s.id === id)?.name || '—';
const prod = id => S.products.find(p => p.id === id);
const staffName = id => S.staff.find(s => s.id === id)?.full_name || '';
const isOwner = () => S.profile?.role === 'owner';
const isManager = () => ['owner', 'director'].includes(S.profile?.role);
// ціни закупки і собівартість бачать лише власник і директор
const seeCost = () => isManager();
const opt = (list, val, label = 'name', empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') +
  list.map(x => `<option value="${esc(x.id)}" ${x.id === val ? 'selected' : ''}>${esc(x[label])}</option>`).join('');
const optKV = (obj, val) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${esc(v)}</option>`).join('');

const KIND = { flower: 'Квіти', decor: 'Декор', packaging: 'Пакування', pot: 'Вазони', service: 'Послуги', gift: 'Подарунки', other: 'Інше' };
const PAY = { cash: 'Готівка', card: 'Картка', iban: 'IBAN', link: 'Оплата за посиланням', terminal: 'Термінал', mixed: 'Змішана', other: 'Інше' };
const CHANNEL = { instagram: 'Instagram', viber: 'Viber', telegram: 'Telegram', phone: 'Телефон', offline: 'Офлайн', site: 'Сайт', second_flowers: 'Second Flowers', other: 'Інше' };
const chanLabel = c => CHANNEL[c] || (c === 'flora24' ? 'Без позначки' : c || '');
const OSTATUS = { new: 'Новий', confirmed: 'Підтверджено', assembling: 'Збирається', ready: 'Готовий', delivering: 'Доставляється', done: 'Виконано', cancelled: 'Скасовано' };
const OSTATUS_TAG = { new: 'w', confirmed: '', assembling: '', ready: '', delivering: 'w', done: 'g', cancelled: 'e' };
const ROLE = { owner: 'Власник', director: 'Директор', admin: 'Адміністратор', florist: 'Флорист', courier: "Кур'єр" };
const ROLE_HINT = { director: 'усе, крім доступів персоналу, реквізитів ФОП та підключення каналів', admin: 'переписки, каса, замовлення, склад, клієнти, фінанси', florist: 'те саме, що адміністратор', courier: 'лише свої замовлення на доставку' };

function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 5500 : 2600);
}
async function q(p) {
  const { data, error } = await p;
  if (error) { toast(error.message, 'err'); App.logError('API: ' + error.message, error.details || error.hint || ''); throw error; }
  return data;
}
// усі рядки запиту, а не лише перша тисяча (сервер віддає щонайбільше 1000 за раз)
async function qAll(build, max = 20000) {
  const out = [];
  for (let from = 0; from < max; from += 1000) { const rows = await q(build().range(from, from + 999)); out.push(...rows); if (rows.length < 1000) break; }
  return out;
}
function modal(title, body, { wide = false, onClose } = {}) {
  const bg = document.createElement('div'); bg.className = 'mb';
  bg.innerHTML = `<div class="m ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="mh"><h2>${esc(title)}</h2><button class="s i ghost" data-x aria-label="Закрити">${ic('x')}</button></div><div class="mbody">${body}</div></div>`;
  let closed = false;
  const close = () => { if (closed) return; closed = true; bg.remove(); onClose && onClose(); };
  bg._close = close;
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  $('[data-x]', bg).onclick = close;
  document.body.appendChild(bg);
  return { el: $('.mbody', bg), close };
}
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; const v = $('.viewer'); if (v) return v.remove(); const all = $$('.mb'); const top = all[all.length - 1]; if (top && top._close) top._close(); });
function confirmBox(text, { ok = 'Так', danger = false } = {}) {
  return new Promise(res => {
    let done = false; const fin = v => { if (!done) { done = true; res(v); } };
    const m = modal('Підтвердіть дію', `<p style="margin:0 0 18px">${esc(text)}</p><div class="row"><span class="sp"></span><button data-n>Скасувати</button><button class="${danger ? 'd' : 'p'}" data-y>${esc(ok)}</button></div>`, { onClose: () => fin(false) });
    $('[data-y]', m.el).onclick = () => { fin(true); m.close(); };
    $('[data-n]', m.el).onclick = () => m.close();
    $('[data-y]', m.el).focus();
  });
}
// невелика форма у вікні: fields = [[name, label, value, type]] → об'єкт значень або null
function promptBox(title, fields, okText = 'Зберегти') {
  return new Promise(res => {
    let done = false; const fin = v => { if (!done) { done = true; res(v); } };
    const m = modal(title, `<form class="form">${fields.map(([k, l, v, t]) => `<label class="f">${esc(l)}<input name="${k}" type="${t || 'text'}" ${t === 'number' ? 'step="any"' : ''} value="${esc(v ?? '')}"></label>`).join('')}</form>
      <div class="row" style="margin-top:14px"><span class="sp"></span><button data-n>Скасувати</button><button class="p" data-y>${esc(okText)}</button></div>`, { onClose: () => fin(null) });
    const go = () => { fin(formData(m.el)); m.close(); };
    $('[data-y]', m.el).onclick = go; $('[data-n]', m.el).onclick = () => m.close();
    $('form', m.el).onsubmit = e => { e.preventDefault(); go(); };
    $('input', m.el)?.focus();
  });
}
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
// Кнопка-око біля кожного поля пароля чи токена: видно, що саме введено (зручно на телефоні)
function pwEyes(root = document) {
  root.querySelectorAll('input[type=password]:not([data-eye])').forEach(inp => {
    inp.dataset.eye = '1';
    const w = document.createElement('span'); w.className = 'pw';
    inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pw-eye'; b.setAttribute('aria-label', 'Показати введене'); b.setAttribute('aria-pressed', 'false'); b.innerHTML = ic('eye');
    b.onclick = e => { e.preventDefault(); const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.innerHTML = ic(show ? 'eye-off' : 'eye'); b.setAttribute('aria-label', show ? 'Сховати введене' : 'Показати введене'); b.setAttribute('aria-pressed', String(show)); inp.focus(); };
    w.appendChild(b);
  });
}
// На телефоні таблиці-списки стають картками: підписи колонок беруться із заголовка самої таблиці
function rtTables(root = document) {
  root.querySelectorAll('.tw table:not([data-rt])').forEach(t => {
    t.dataset.rt = '1';
    if (t.querySelector('input,select,textarea')) return;
    const rows = [...t.rows], head = rows.find(r => r.cells.length && [...r.cells].every(c => c.tagName === 'TH'));
    if (!head || rows.length < 2) return;
    const labels = [...head.cells].map(c => c.textContent.trim());
    head.classList.add('rt-head'); t.classList.add('rt');
    rows.forEach(r => {
      if (r === head) return; let titled = false;
      [...r.cells].forEach((c, i) => {
        if (c.colSpan > 1) return;
        c.dataset.l = labels[i] || '';
        const text = c.textContent.trim();
        if (!text && c.querySelector('img,.thumb')) c.classList.add('rt-img');
        else if (!titled && text) { c.classList.add('rt-title'); titled = true; }
        else if (!text && !c.children.length) c.classList.add('rt-empty');
      });
    });
  });
}
new MutationObserver(() => { pwEyes(); rtTables(); }).observe(document.documentElement, { childList: true, subtree: true });
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Скопійовано'); } catch { window.prompt('Скопіюйте:', text); } }
async function uploadPhoto(file, folder) {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await q(sb.storage.from('photos').upload(path, file, { upsert: false }));
  return sb.storage.from('photos').getPublicUrl(path).data.publicUrl;
}

/* ---- журнал помилок: щоб власник бачив, що ламається у співробітників ---- */
App._errSeen = new Map();
App.logError = (message, stack) => {
  try {
    message = String(message || '').slice(0, 1500); if (!message || !S.user) return;
    if (/ResizeObserver loop|Script error\.?$|Load failed|Failed to fetch|NetworkError/i.test(message) && !stack) return;
    const now = Date.now(); if (now - (App._errSeen.get(message) || 0) < 60000 || App._errSeen.size > 40) return;
    App._errSeen.set(message, now);
    sb.from('client_errors').insert({ page: location.hash.slice(0, 120), message, stack: String(stack || '').slice(0, 5000), ua: navigator.userAgent.slice(0, 250) }).then(() => {});
  } catch {}
};
window.addEventListener('error', e => App.logError(e.message, e.error?.stack || `${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', e => { const r = e.reason; if (r && r.code && r.message && r.details !== undefined) return; App.logError('Promise: ' + (r?.message || r), r?.stack); });

/* ---- Вибір товару з пошуком (для приходу, списання, букетів…) ---- */
class LineEditor {
  constructor(root, { cols = ['qty'], shop = null, kinds = null, onChange } = {}) {
    Object.assign(this, { root, cols, shop, kinds, onChange, lines: [], stock: {} });
    this.root.innerHTML = `
      <div class="row"><input class="sp le-s" placeholder="Пошук товару (назва, артикул)…" list="le-dl-${this.uid = Math.random().toString(36).slice(2, 7)}">
      <datalist id="le-dl-${this.uid}"></datalist><button class="s le-new">${ic('plus', 'sm')} Новий товар</button></div>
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
      <td><button class="s i d" data-del="${i}" aria-label="Прибрати">${ic('x', 'sm')}</button></td></tr>`).join('') || `<tr><td colspan="9" class="muted">Додайте товари через пошук</td></tr>`;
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
    qAll(() => sb.from('products').select('*').order('name')),
    q(sb.from('profiles').select('*').order('full_name')),
    q(sb.from('suppliers').select('*').order('name')),
    q(sb.from('settings').select('*')),
  ]);
  Object.assign(S, { shops, entities: ents, cats, products: prods, staff, suppliers: sup });
  S.settings = Object.fromEntries(sets.map(s => [s.key, s.value]));
  if (!S.shops.find(s => s.id === S.shop)) S.shop = S.profile.shop_id || S.shops[0]?.id || '';
}
App.reloadProducts = async () => { S.products = await qAll(() => sb.from('products').select('*').order('name')); };
App.setShop = id => { S.shop = id; localStorage.setItem('crm_shop', id); route(); };

/* ---- Розмітка ---- */
// [адреса, іконка, назва, кому видно]: all — усім; sell — усім, крім кур'єра; manager — власник і директор; owner — лише власник
const NAV = [
  ['', 'house', 'Головна', 'all'], ['inbox', 'messages-square', 'Переписки', 'sell'], ['photos', 'images', 'Фото', 'sell'], null,
  ['pos', 'receipt-text', 'Каса', 'sell'], ['orders', 'calendar-check', 'Замовлення', 'all'], ['bouquets', 'flower-2', 'Букети', 'sell'], null,
  ['stock', 'package', 'Склад', 'sell'], ['products', 'tags', 'Товари', 'sell'], ['clients', 'users', 'Клієнти', 'sell'], null,
  ['finance', 'wallet', 'Фінанси', 'sell'], ['payroll', 'banknote', 'Зарплата', 'manager'], ['analytics', 'chart-column', 'Аналітика', 'manager'], ['marketing', 'megaphone', 'Маркетинг', 'manager'], null,
  ['status', 'activity', 'Стан системи', 'manager'], ['import', 'upload', 'Імпорт', 'owner'], ['settings', 'settings', 'Налаштування', 'manager'],
];
function navAllowed(n) {
  const r = S.profile.role;
  if (n[3] === 'owner') return isOwner();
  if (n[3] === 'manager') return isManager();
  if (r === 'courier') return n[3] === 'all';
  return true;
}
function navList() { // без порожніх груп і зайвих розділювачів
  const out = [];
  NAV.forEach(n => { if (n === null) { if (out.length && out[out.length - 1] !== null) out.push(null); } else if (navAllowed(n)) out.push(n); });
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}
/* ---------- нічний режим: у кожного свій, зберігається на пристрої; поки не обрано — як у системі ---------- */
const Theme = {
  get() { try { return localStorage.getItem('crm_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch { return 'light'; } },
  get dark() { return document.documentElement.dataset.theme === 'dark'; },
  apply(t) { document.documentElement.dataset.theme = t; const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#151017' : '#26142A'; },
  toggle() { const t = this.dark ? 'light' : 'dark'; try { localStorage.setItem('crm_theme', t); } catch {} this.apply(t); if (S.profile) route(); else if (typeof App.start === 'function') {} },
};
Theme.apply(Theme.get());
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!localStorage.getItem('crm_theme')) { Theme.apply(Theme.get()); if (S.profile) route(); } }); } catch {}

/* ---------- застосунок: CRM встановлюється на телефон і комп'ютер прямо з браузера ---------- */
App._install = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); App._install = e; });
addEventListener('appinstalled', () => { App._install = null; toast('Застосунок встановлено'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.open) location.href = e.data.open; });   // натиснули на пуш
if ('serviceWorker' in navigator && location.protocol === 'https:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
App.installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/* ---------- оновлення: відкрита сторінка сама помічає, що на сайті вже новіша версія, і пропонує оновитись ---------- */
const Ver = {
  cur: +((((document.querySelector('script[src*="app.js?v="]') || {}).src || '').match(/v=(\d+)/) || [])[1] || 0),
  last: 0, shown: false,
  async check() {
    if (Ver.shown || !Ver.cur || document.hidden || Date.now() - Ver.last < 60000) return;
    Ver.last = Date.now();
    try {
      const r = await fetch('index.html', { cache: 'no-store' }); if (!r.ok) return;
      const v = +(((await r.text()).match(/app\.js\?v=(\d+)/) || [])[1] || 0);
      if (v > Ver.cur) Ver.offer();
    } catch { /* немає мережі — перевіримо наступного разу */ }
  },
  offer() {
    Ver.shown = true;
    const b = document.createElement('div'); b.className = 'upd'; b.setAttribute('role', 'status');
    b.innerHTML = '<span>Вийшло оновлення CRM</span><button class="p" type="button">Оновити</button>';
    b.querySelector('button').onclick = () => location.reload();
    document.body.appendChild(b);
  },
};
document.addEventListener('visibilitychange', () => Ver.check());
setInterval(() => Ver.check(), 5 * 60000);
App.installBox = () => {
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const inApp = /Telegram|Instagram|FBAN|FBAV|Viber|Line\//i.test(ua) || (ios && !/Safari/.test(ua));
  const steps = ios ? `<ol><li>Відкрийте цю сторінку саме в <b>Safari</b>${inApp ? ' (зараз вона відкрита всередині іншого застосунку: натисніть «…» або значок компаса і оберіть «Відкрити в Safari»)' : ''}.</li><li>Натисніть <b>«Поділитися»</b> (квадрат зі стрілкою вгору).</li><li>Оберіть <b>«На початковий екран»</b> → «Додати».</li></ol>`
    : android ? `<ol><li>Відкрийте цю сторінку в <b>Chrome</b>.</li><li>Меню <b>⋮</b> → <b>«Встановити застосунок»</b> (або «Додати на головний екран»).</li></ol>`
    : `<ol><li><b>Chrome або Edge</b> (Windows і Mac): значок встановлення в адресному рядку праворуч або меню ⋮ → «Транслювати, зберегти та поділитися» → «Встановити сторінку як застосунок».</li><li><b>Safari на Mac</b>: меню «Файл» → «Додати до Dock».</li></ol>`;
  const m = modal('Застосунок White Flo CRM', `<p style="margin-top:0">CRM встановлюється як звичайний застосунок: окрема іконка, окреме вікно без адресного рядка. Працює на iPhone, Android, Windows і Mac, оновлюється сама.</p>
    ${App._install ? `<button class="p big" id="inst-go" style="width:100%">${ic('monitor-down')} Встановити зараз</button><p class="small muted">Або вручну:</p>` : ''}${steps}
    <p class="small muted">Вхід той самий: пошта і пароль. Звук і сповіщення налаштовуються на кожному пристрої окремо.</p>`);
  if ($('#inst-go', m.el)) $('#inst-go', m.el).onclick = async () => { const e = App._install; if (!e) return; e.prompt(); try { await e.userChoice; } catch {} App._install = null; m.close(); };
};
function shell() {
  const cur = location.hash.replace(/^#\/?/, '').split('/')[0];
  const nav = navList();
  const shopSel = S.shops.length > 1 ? `<select class="shopsel" aria-label="Магазин" onchange="App.setShop(this.value)">${opt(S.shops, S.shop)}</select>` : '';
  const link = n => `<a href="#/${n[0]}" class="${cur === n[0] ? 'on' : ''}">${ic(n[1])}<span>${n[2]}</span></a>`;
  $('#root').innerHTML = `<div class="layout">
    <aside class="side"><a class="brand" href="#/">${brandMark(30)}<b>White Flo</b><small>CRM</small></a>${shopSel}
      <nav>${nav.map(n => n === null ? '<div class="gap"></div>' : link(n)).join('')}</nav>
      ${App.installed() ? '' : `<button class="install" onclick="App.installBox()">${ic('smartphone', 'sm')}<span>Встановити застосунок</span></button>`}
      <div class="me"><div><b>${esc(S.profile.full_name || '')}</b>${ROLE[S.profile.role]}</div><button class="s i" onclick="Theme.toggle()" aria-label="${Theme.dark ? 'Денний режим' : 'Нічний режим'}" title="${Theme.dark ? 'Денний режим' : 'Нічний режим'}">${ic(Theme.dark ? 'sun' : 'moon', 'sm')}</button><button class="s i" onclick="App.logout()" aria-label="Вийти" title="Вийти">${ic('log-out', 'sm')}</button></div></aside>
    <main><div class="topbar"><a class="brand" href="#/">${brandMark(24)}White Flo</a>${shopSel}<button class="i" onclick="App.menu()" aria-label="Меню">${ic('menu')}</button></div><div id="page"></div></main>
    <nav class="bottom">${nav.filter(n => n && ['', 'inbox', 'pos', 'orders'].includes(n[0])).map(link).join('')}
      <a href="#" onclick="App.menu();return false">${ic('menu')}<span>Ще</span></a></nav></div>`;
}
App.menu = () => {
  const m = modal('Меню', `<div class="grid" style="grid-template-columns:1fr 1fr;gap:8px">${navList().filter(Boolean).map(n => `<a class="btn" style="justify-content:flex-start" href="#/${n[0]}">${ic(n[1])} ${n[2]}</a>`).join('')}</div>
    <button style="margin-top:12px;width:100%" onclick="Theme.toggle()">${ic(Theme.dark ? 'sun' : 'moon', 'sm')} ${Theme.dark ? 'Денний режим' : 'Нічний режим'}</button>
    ${App.installed() ? '' : `<button style="margin-top:8px;width:100%" onclick="App.installBox()">${ic('smartphone', 'sm')} Встановити застосунок на цей пристрій</button>`}
    <div class="row" style="margin-top:16px"><span class="muted small sp">${esc(S.profile.full_name || '')}, ${ROLE[S.profile.role].toLowerCase()}</span><button onclick="App.logout()">${ic('log-out', 'sm')} Вийти</button></div>`);
  $$('a', m.el).forEach(a => a.addEventListener('click', m.close));
};
App.logout = async () => { await sb.auth.signOut(); location.hash = ''; location.reload(); };

async function route() {
  if (!S.profile) return;
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  const n = NAV.find(x => x && x[0] === name);
  if (n && !navAllowed(n)) { location.hash = '#/'; return; }
  $$('.mb').forEach(x => x._close ? x._close() : x.remove());
  shell();
  const page = PAGES[name || 'dashboard'] || PAGES.dashboard;
  const el = $('#page');
  try { await page.render(el, ...args); } catch (e) { console.error(e); App.logError('Сторінка «' + (name || 'Головна') + '»: ' + e.message, e.stack); el.innerHTML += `<div class="note bad" style="margin-top:12px">Не вдалося показати сторінку: ${esc(e.message)}. Оновіть сторінку; якщо повториться — напишіть власнику.</div>`; }
  if (typeof Notify !== 'undefined') Notify.paint();
}
window.addEventListener('hashchange', route);

/* ---- Вхід ---- */
const PETALS = `<svg class="petals" viewBox="0 0 200 200" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.2">${[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map(a => `<ellipse cx="100" cy="46" rx="20" ry="46" transform="rotate(${a} 100 100)"/>`).join('')}<circle cx="100" cy="100" r="13"/></g></svg>`;
function authShell(inner) {
  $('#root').innerHTML = `<div class="auth"><section class="auth-art">${PETALS}
      <div class="logo">${brandMark(38)}White Flo <span style="font:600 12px var(--font);letter-spacing:.08em;border:1px solid rgba(255,255,255,.3);border-radius:6px;padding:3px 6px;color:#E6D6EA">CRM</span></div>
      <div><h2>Квіти, замовлення і клієнти в одному місці</h2><p>Переписки з Instagram і месенджерів, каса, склад, доставка та оплата за посиланням.</p></div></section>
    <section class="auth-form"><div class="login">${inner}</div></section></div>`;
}
function renderLogin(msg = '', mode = 'in') {
  const inv = App.invite;
  if (inv) mode = 'up';
  authShell(`<h1>${mode === 'up' ? 'Реєстрація' : 'Вхід'}</h1>
    <p class="sub">${inv ? `Вас запрошено до команди як <b>${esc(ROLE[inv.role] || inv.role)}</b>. Придумайте пароль — і одразу почнете працювати.` : mode === 'up' ? 'Після реєстрації власник має підтвердити ваш доступ.' : 'Увійдіть зі своєю поштою і паролем.'}</p>
    <form id="lf" class="grid" method="get" action="">
      ${mode === 'up' ? `<label class="f">Ім'я та прізвище<input name="full_name" value="${esc(inv?.full_name || '')}" autocomplete="name" required></label>` : ''}
      <label class="f">Email<input name="email" type="email" required autocomplete="username" id="email" value="${esc(inv?.email || '')}"></label>
      <label class="f">Пароль${mode === 'up' ? ' (щонайменше 6 символів)' : ''}<input name="password" type="password" required minlength="6" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}" id="password"></label>
      <button class="p">${mode === 'up' ? 'Зареєструватися' : 'Увійти'}</button>
      ${mode === 'in' ? '<a href="#" id="fp" class="small">Забули пароль?</a>' : ''}
      ${msg ? `<div class="note">${esc(msg)}</div>` : ''}</form>
    <p class="small muted" style="margin-top:18px;text-align:center">${mode === 'up' ? 'Вже маєте акаунт? <a href="#" id="sw">Увійти</a>' : 'Ще не маєте акаунта? <a href="#" id="sw">Зареєструватися</a>'}</p>`);
  $('#sw').onclick = e => { e.preventDefault(); if (mode === 'up') App.invite = null; renderLogin('', mode === 'up' ? 'in' : 'up'); };
  if ($('#fp')) $('#fp').onclick = async e => {
    e.preventDefault();
    const email = $('#lf [name=email]').value.trim();
    if (!email) return toast('Спочатку впишіть email', 'err');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) return toast(error.message, 'err');
    renderLogin(`Лист для зміни пароля надіслано на ${email}. Відкрийте посилання з листа (перевірте «Спам»).`);
  };
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const f = formData(e.target); const btn = $('#lf button.p'); btn.disabled = true;
    const r = mode === 'in' ? await sb.auth.signInWithPassword({ email: f.email, password: f.password })
      : await sb.auth.signUp({ email: f.email, password: f.password, options: { data: { full_name: f.full_name, invite: inv?.token || undefined } } });
    btn.disabled = false;
    if (r.error) return toast(/Invalid login credentials/i.test(r.error.message) ? 'Невірний email або пароль' : /already registered/i.test(r.error.message) ? 'Такий email уже зареєстровано — увійдіть' : r.error.message, 'err');
    if (mode === 'up' && !r.data.session) return renderLogin('Підтвердіть email з листа, потім увійдіть.');
    App.invite = null;
    boot();
  };
}

function renderNewPassword() {
  authShell(`<h1>Новий пароль</h1><p class="sub">Придумайте новий пароль для входу.</p><form id="np" class="grid">
    <label class="f">Новий пароль<input name="p1" type="password" required minlength="6" autocomplete="new-password"></label>
    <label class="f">Ще раз<input name="p2" type="password" required minlength="6" autocomplete="new-password"></label>
    <button class="p">Зберегти пароль</button></form>`);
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
  const qp = new URLSearchParams(location.search);
  // Якщо форму входу відправив браузер/менеджер паролів напряму (дані опинились в адресі) — одразу прибираємо їх з адреси і входимо
  if (qp.get('email') && qp.get('password')) {
    const email = qp.get('email'), password = qp.get('password');
    history.replaceState(null, '', location.pathname + location.hash);
    const r = await sb.auth.signInWithPassword({ email, password });
    if (r.error) return renderLogin('Невірний email або пароль');
  }
  const inviteToken = qp.get('invite');
  const { data: { session } } = await sb.auth.getSession();
  if (App.recovering) return renderNewPassword();
  if (location.search || /access_token|type=recovery/.test(location.hash)) history.replaceState(null, '', location.pathname + (/access_token/.test(location.hash) ? '' : location.hash));
  if (!session) {
    if (inviteToken) {
      const { data: inv } = await sb.rpc('invite_info', { p_token: inviteToken });
      if (inv) App.invite = { ...inv, token: inviteToken };
      else return renderLogin('Це запрошення вже використане або застаріло. Попросіть власника створити нове.');
    }
    return renderLogin();
  }
  S.user = session.user;
  const { data: prof } = await sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle();
  if (!prof || !prof.active) {
    authShell(`<h1>Очікує підтвердження</h1><p class="sub">Власник має відкрити вам доступ: Налаштування → Команда. Після цього оновіть сторінку.</p><div class="row"><button class="p" onclick="location.reload()">${ic('refresh-cw', 'sm')} Оновити</button><button onclick="App.logout()">Вийти</button></div>`);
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
  from: localDate(), to: localDate(),
  async render(el) {
    const t = localDate(), tm = addDays(t, 1);
    const hello = (() => { const h = new Date().getHours(); return h < 5 ? 'Доброї ночі' : h < 12 ? 'Доброго ранку' : h < 18 ? 'Добрий день' : 'Добрий вечір'; })();
    el.innerHTML = `<div class="page-head"><h1>${hello}, ${esc((S.profile.full_name || '').split(' ')[0])}</h1><span class="muted">${new Date().toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div><div id="d"><div class="empty">Завантаження…</div></div>`;
    const courier = S.profile.role === 'courier';
    let ordQ = sb.from('orders').select('*').in('due_date', [t, tm]).neq('status', 'cancelled').order('due_time');
    if (courier) ordQ = ordQ.eq('courier_id', S.user.id);
    const [orders, sales, dates, waiting] = await Promise.all([
      q(ordQ),
      courier ? [] : q(sb.from('sales').select('total,cost_total,shop_id,payment_method').eq('status', 'completed').gte('created_at', dayStart(t)).lt('created_at', dayStart(tm)).limit(1000)),
      courier ? [] : q(sb.from('client_dates').select('*, clients(name,phone)')),
      courier ? { count: 0 } : sb.from('conversations').select('id', { count: 'exact', head: true }).eq('needs_reply', true).neq('status', 'done'),
    ]);
    const rev = sales.reduce((a, s) => a + +s.total, 0);
    const fl = S.settings.flora_sync;
    const upcoming = dates.map(d => ({ ...d, next: nextOccurrence(d.date) })).filter(d => d.next <= addDays(t, 7)).sort((a, b) => a.next.localeCompare(b.next));
    const ol = list => list.length ? `<table>${list.map(o => `<tr class="click" onclick="PAGES.orders.open('${o.id}')"><td style="width:64px"><b>${esc(o.due_time || '—')}</b></td><td>№${o.number} ${esc(o.recipient_name || '')}<div class="small muted">${esc(o.address || (o.delivery_type === 'pickup' ? 'Самовивіз' : ''))}</div></td><td class="num"><span class="tag ${OSTATUS_TAG[o.status]}">${OSTATUS[o.status]}</span></td></tr>`).join('')}</table>` : '<div class="muted">Немає</div>';
    const td = orders.filter(o => o.due_date === t), tmr = orders.filter(o => o.due_date === tm);
    const mgr = isManager();
    $('#d', el).innerHTML = `${courier ? '' : '<div id="dmark"></div>'}
      ${mgr ? `<div style="margin-bottom:16px"><div class="row" style="margin-bottom:10px">${periodPicker('PAGES.dashboard')}</div><div id="dpa"><div class="empty">Завантаження…</div></div></div>` : ''}
      ${courier ? '' : `<div class="grid g4">
        ${mgr ? '' : `<div class="card kpi hero"><div class="v">${money(rev)}</div><div class="l">Виручка сьогодні</div></div>
        <div class="card kpi"><div class="v">${sales.length}</div><div class="l">Чеків, середній ${money(sales.length ? rev / sales.length : 0)}</div></div>`}
        <a class="card kpi" href="#/orders" style="text-decoration:none;color:inherit"><div class="v">${td.length} <span class="muted" style="font-weight:500">/ ${tmr.length}</span></div><div class="l">Замовлень сьогодні / завтра</div></a>
        <a class="card kpi" href="#/inbox" style="text-decoration:none;color:inherit"><div class="v" style="${waiting.count ? 'color:var(--rose)' : ''}">${waiting.count ?? 0}</div><div class="l">Клієнтів чекають відповіді</div></a></div>`}
      ${!courier && fl ? `<a class="small muted" href="${isManager() ? '#/status' : '#/'}" style="display:inline-flex;gap:6px;align-items:center;margin-top:10px;text-decoration:none"><span class="dot ${fl.ok ? (Date.now() - new Date(fl.at) < 3 * 3600e3 ? 'ok' : 'warn') : 'bad'}"></span>Дані з Flora24 оновлено ${ago(fl.at)} тому${fl.ok ? '' : ' — з помилкою'}</a>` : ''}
      <div class="grid g2" style="margin-top:14px">
        <div class="card"><h3>Замовлення на сьогодні</h3>${ol(td)}</div>
        <div class="card"><h3>Замовлення на завтра</h3>${ol(tmr)}</div>
        ${courier ? '' : `<div class="card"><h3>Важливі дати клієнтів на 7 днів</h3>${upcoming.map(d => `<div class="row" style="padding:3px 0"><span class="sp">${esc(d.clients?.name || '')} — ${esc(d.title)}</span><span class="small">${dd(d.next)}</span>${d.clients?.phone ? `<a class="btn s i" href="tel:${esc(d.clients.phone)}" aria-label="Подзвонити">${ic('phone', 'sm')}</a>` : ''}</div>`).join('') || '<div class="muted">Немає</div>'}</div>`}
      </div>`;
    if (mgr) this.period($('#dpa', el));
    if (!courier) this.marks($('#dmark', el));
  },
  // нагадування: продажі за сьогодні без позначки у Flora24 «хто прийняв» (адміністратор) і «хто зробив» (флорист)
  async marks(box) {
    const { data, error } = await sb.rpc('unmarked_sales', {});
    if (error || !box || !box.isConnected || !data?.length) return;
    const late = new Date().getHours() >= 19;
    const tm = x => new Date(x).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    box.innerHTML = `<div class="card" style="margin-bottom:14px;border:2px solid ${late ? 'var(--err)' : 'var(--amber-line)'}">
      <h3 style="margin-top:0">${ic('triangle-alert', 'sm')} Позначте у Flora24, хто прийняв і хто зробив: ${data.length} ${data.length === 1 ? 'замовлення' : 'замовлень'} за сьогодні</h3>
      <div class="tw"><table>${data.map(x => `<tr><td style="width:56px">${tm(x.at)}</td><td>${esc(x.ref || '')}${x.client ? `<div class="small muted">${esc(x.client)}</div>` : ''}</td><td class="num">${money(x.total)}</td><td>${x.need_admin ? '<span class="tag e">хто прийняв</span> ' : ''}${x.need_florist ? '<span class="tag e">хто зробив</span>' : ''}</td></tr>`).join('')}</table></div>
      <p class="small muted" style="margin-bottom:0">Поставте в «Мітках» замовлення у Flora24 ім'я адміністратора, який прийняв замовлення, і флориста, який зробив букет. Без цього не нарахується відсоток. Не закривайте зміну, поки цей список не стане порожнім. CRM бачить зміни з Flora24 раз на годину.</p></div>`;
  },
  async saveRent() {
    const v = num($('#rentm').value);
    if (!(v >= 0)) return toast('Вкажіть суму', 'err');
    await q(sb.from('settings').upsert({ key: 'rent_monthly', value: { amount: v } }));
    S.settings.rent_monthly = { amount: v }; toast('Оренду збережено'); route();
  },
  async saveCosts(ym) {
    const acc = num($('#cst-acc').value), ut = num($('#cst-ut').value), inet = num($('#cst-in').value);
    const fixed = { ...(S.settings.fixed_costs || {}), accountant: acc };
    const mc = { ...(S.settings.monthly_costs || {}), [ym]: { ...((S.settings.monthly_costs || {})[ym] || {}), utilities: ut, internet: inet } };
    await q(sb.from('settings').upsert([{ key: 'fixed_costs', value: fixed }, { key: 'monthly_costs', value: mc }]));
    S.settings.fixed_costs = fixed; S.settings.monthly_costs = mc; toast('Витрати збережено'); route();
  },
  // Лише власник і директор: виручка з окремо Second Flowers, витрати за категоріями, реклама Meta по брендах
  async period(box) {
    const shop = S.shops.length > 1 ? null : S.shop;   // головна власника — по всіх магазинах
    const [r, ads, leads] = await Promise.all([
      q(sb.rpc('report', { p_from: this.from, p_to: this.to, p_shop: shop })),
      sb.functions.invoke('meta-ads', { body: { from: this.from, to: this.to } }).then(x => x.error ? { error: 'unavailable' } : x.data).catch(() => ({ error: 'unavailable' })),
      adLeads(this.from, this.to),
    ]);
    if (!box.isConnected) return;
    const pf = profitOf(r), sc = secondOf(r);
    const accs = (ads && ads.accounts) || [];
    const adUah = accs.reduce((a, x) => a + (+x.spend_uah || 0), 0);
    const byBrand = {}; accs.forEach(x => { if (x.error) return; const b = byBrand[x.brand] ||= { spend: 0, uah: 0, cur: x.currency, list: [] }; b.spend += +x.spend || 0; b.uah += +x.spend_uah || 0; b.conv = (b.conv || 0) + (+x.conversations || 0); b.list.push(x); });
    // колір стану: зелений — крутиться, жовтий — пауза або не крутиться, червоний — не оплачено (з сумою боргу) або акаунт не працює
    const STATE = { running: ['', 'Крутиться'], stopped: ['w', 'Пауза, не крутиться'], pay: ['e', 'Не оплачено'], off: ['e', 'Акаунт не працює'] };
    const debtLine = x => !(+x.debt > 0) ? '' : (x.state === 'pay' || x.state === 'off')
      ? `<div class="small" style="color:var(--err);font-weight:600">Борг ${(+x.debt).toFixed(2)} ${esc(x.currency || '')}${x.debt_uah ? ` ≈ ${money(x.debt_uah)}` : ''}</div>`
      : `<div class="small muted" title="Нараховано Meta, буде списано з картки при наступному списанні">До списання ${(+x.debt).toFixed(2)} ${esc(x.currency || '')}${x.debt_uah ? ` ≈ ${money(x.debt_uah)}` : ''}</div>`;
    const isSecond = b => /second/i.test(b || '');
    // реальні списання Facebook з карток Монобанку
    const mono = ads?.mono || {};
    const monoHtml = !ads?.accounts ? '' : !mono.connected
      ? `<div class="note" style="margin-top:10px">Реальні списання Facebook у гривнях і курс банку з’являться після підключення токена Монобанку (лише читання). ${isOwner() ? 'Кроки в README, оновлення 9.' : 'Підключає власник.'}</div>`
      : `<div style="margin-top:12px"><h3 style="margin-bottom:6px">Списання з Монобанку</h3>
        ${mono.charges?.length ? `<div class="row" style="gap:18px;margin-bottom:6px"><div><b>${money(mono.total_uah)}</b><div class="small muted">списано за період, ${mono.charges.length} платеж.</div></div>${mono.rate_usd ? `<div><b>${(+mono.rate_usd).toFixed(2)} ₴</b><div class="small muted">середній курс за $ (${(+mono.total_usd).toFixed(2)} $)</div></div>` : ''}</div>
        <div class="tw"><table><tr><th>Дата</th><th class="num">₴</th><th class="num">Сума Meta</th><th class="num">Курс</th></tr>${mono.charges.slice().reverse().map(c => `<tr><td>${dd(c.day)} <span class="small muted">${esc(c.account || '')}</span></td><td class="num">${money(c.amount_uah)}</td><td class="num">${c.op_ccy === 'UAH' ? '—' : `${(+c.op_amount).toFixed(2)} ${esc(c.op_ccy)}`}</td><td class="num">${c.rate ? (+c.rate).toFixed(2) : '—'}</td></tr>`).join('')}</table></div>`
        : `<div class="muted small">За цей період списань Facebook з карток Монобанку немає${Object.keys(mono.synced || {}).length ? '' : ' або виписка ще завантажується (до кількох хвилин)'}.</div>`}
        ${mono.error ? `<div class="small" style="color:var(--err)">Монобанк: ${esc(mono.error)}</div>` : ''}</div>`;
    const adsHtml = ads?.error === 'no_token' || ads?.error === 'unavailable'
      ? `<div class="note">Реклама Meta ще не підключена до CRM. ${isOwner() ? 'Потрібні функція meta-ads у Supabase і токен Meta з правом читання реклами (META_TOKEN), див. README, оновлення 5.' : 'Підключає власник.'}</div>`
      : ads?.error ? `<div class="note bad">Не вдалося отримати дані реклами Meta: ${esc(ads.error)}</div>`
      : `<div class="tw"><table><tr><th>Бренд</th><th class="num">Витрачено</th><th class="num" title="Скільки людей написали в Direct / Messenger після реклами (рахує Meta) і скільки коштувала одна така переписка">Переписки з реклами</th><th class="num" title="Нові люди, які вперше написали в Instagram бренду за цей період (бачить CRM, з реклами і без)">Нові в Direct</th><th>Стан</th></tr>${Object.entries(byBrand).map(([b, v]) => `<tr><td><b>${esc(b)}</b>${v.list.length > 1 ? `<div class="small muted">${v.list.map(x => esc(x.name)).join(', ')}</div>` : ''}</td><td class="num">${v.spend.toFixed(2)} ${esc(v.cur || '')}${v.uah ? `<div class="small muted">≈ ${money(v.uah)}</div>` : ''}</td>${isSecond(b) ? '<td></td><td></td>' : `<td class="num">${v.conv ? `<b>${v.conv}</b>${v.uah ? `<div class="small muted">${money(v.uah / v.conv)} за 1</div>` : ''}` : '0'}</td><td class="num">${leads?.[b] == null ? '<span class="muted">—</span>' : `<b>${leads[b]}</b>${v.uah && leads[b] ? `<div class="small muted">${money(v.uah / leads[b])} за 1</div>` : ''}`}</td>`}<td>${v.list.map(x => `<span class="tag ${STATE[x.state]?.[0] || ''}" title="${esc(x.name + ': ' + x.status)}">${STATE[x.state]?.[1] || esc(x.status)}</span>${debtLine(x)}${x.state === 'pay' || x.state === 'off' ? `<div class="small muted">${esc(x.name)}: ${esc(x.status)}</div>` : ''}`).join(' ')}</td></tr>`).join('')}</table></div>
        ${accs.some(x => x.error) ? `<div class="small muted">Не прочиталось: ${accs.filter(x => x.error).map(x => esc(x.brand + ' (' + x.id + ')')).join(', ')}</div>` : ''}
        <p class="small muted">За даними Meta${ads?.rate_usd ? `, у гривнях за курсом на кожен день: ${rateNote(ads)}` : ''}. «Нові в Direct» — люди, які вперше написали в Instagram бренду (CRM бачить переписки з 10 грудня 2026). Second Flowers продає через Telegram, тому переписки для нього не рахуються. Реклама тут лише відображається, CRM її не змінює.</p>${monoHtml}`;
    // Оренда по днях: місячна сума з налаштувань (settings.rent_monthly) ділиться на дні місяця, записана в «Витратах» оренда тут не рахується
    const rentM = +(S.settings.rent_monthly?.amount) || 0, isRent = c => /оренд|аренд/i.test(c || '');
    let exps = (r.expense_cats || []), expTotal = +r.expenses || 0, rentDays = 0, rentShare = 0;
    // логістичних витрат у магазинів немає: категорію з Flora24 тут не показуємо і не рахуємо
    const isHidden = c => /логіст/i.test(c || '');
    const hidden = exps.filter(e => isHidden(e.cat)).reduce((a, e) => a + +e.amount, 0);
    if (hidden) { exps = exps.filter(e => !isHidden(e.cat)); expTotal -= hidden; }
    if (rentM) {
      for (let d = this.from; d <= this.to; d = addDays(d, 1)) { const y = +d.slice(0, 4), m = +d.slice(5, 7); rentShare += rentM / new Date(y, m, 0).getDate(); rentDays++; }
      rentShare = Math.round(rentShare * 100) / 100;
      const recorded = exps.filter(e => isRent(e.cat)).reduce((a, e) => a + +e.amount, 0);
      exps = [{ cat: `Оренда: частка за ${rentDays} дн. (${money(rentM)} на місяць)`, amount: rentShare, rent: true }, ...exps.filter(e => !isRent(e.cat))];
      expTotal = expTotal - recorded + rentShare;
    }
    // бухгалтер (постійна сума на місяць), комуналка й інтернет (вводяться щомісяця) — частка за дні періоду, як оренда
    const share = monthShare(this.from, this.to), ym = this.to.slice(0, 7);
    const fixed = S.settings.fixed_costs || {}, monthly = (S.settings.monthly_costs || {})[ym] || {};
    const swap = (re, label, amount) => {
      if (!(amount > 0)) return;
      const recorded = exps.filter(e => re.test(e.cat || '')).reduce((a, e) => a + +e.amount, 0);
      exps = [...exps.filter(e => !re.test(e.cat || '')), { cat: label, amount: r2(amount) }];
      expTotal = expTotal - recorded + r2(amount);
    };
    swap(/бухгалт/i, `Бухгалтер: частка (${money(fixed.accountant)} на місяць)`, (+fixed.accountant || 0) * share);
    // комуналка й інтернет: за місяць, у якому закінчується період; для іншого місяця беремо його власну суму
    let util = 0, inet = 0;
    for (let d = this.from; d <= this.to; d = addDays(d, 1)) { const mc = (S.settings.monthly_costs || {})[d.slice(0, 7)] || {}, dim = new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate(); util += (+mc.utilities || 0) / dim; inet += (+mc.internet || 0) / dim; }
    swap(/комунал|коммунал|світло|електроенерг/i, 'Комунальні послуги: частка за період', util);
    swap(/інтернет|интернет/i, 'Інтернет: частка за період', inet);
    const pay = await payrollCalc(this.from, this.to).catch(() => null);
    if (!box.isConnected) return;
    swap(/зарплат|аванс|ставк/i, 'Зарплата за ставками (розділ «Зарплата»)', pay?.total || 0);
    const costForm = isManager() ? `<details style="margin-top:8px"><summary class="small">Бухгалтер, комуналка, інтернет</summary>
      <div class="row" style="margin-top:6px"><label class="f" style="flex:1">Бухгалтер на місяць, ₴<input type="number" id="cst-acc" value="${fixed.accountant || ''}"></label></div>
      <div class="row"><label class="f" style="flex:1">Комуналка за ${ym}, ₴<input type="number" id="cst-ut" value="${monthly.utilities || ''}" placeholder="Сума за місяць"></label><label class="f" style="flex:1">Інтернет за ${ym}, ₴<input type="number" id="cst-in" value="${monthly.internet || ''}" placeholder="Сума за місяць"></label></div>
      <div class="row"><span class="sp"></span><button class="s" onclick="PAGES.dashboard.saveCosts('${ym}')">Зберегти</button></div></details>` : '';
    const rentForm = isManager() ? `<div class="row" style="margin-top:8px"><label class="f" style="flex:1">Оренда на місяць, ₴<input type="number" id="rentm" value="${rentM || ''}" placeholder="Сума за місяць"></label><button class="s" onclick="PAGES.dashboard.saveRent()">Зберегти</button></div>` : '';
    box.innerHTML = `<div class="grid g4">
        <div class="card kpi hero"><div class="v">${money(r.revenue)}</div><div class="l">Виручка всього</div></div>
        ${secondCards(r)}
        <div class="card kpi"><div class="v">${r.checks}</div><div class="l">Чеків, середній ${money(r.avg_check)}</div></div>
        <div class="card kpi"><div class="v">${pf.gross == null ? '—' : (pf.partial ? '≈ ' : '') + money(pf.gross)}</div><div class="l">Валовий прибуток${pf.partial ? ', оцінка' : ''}</div></div>
        <div class="card kpi"><div class="v">${money(expTotal)}</div><div class="l">Витрати за період${rentM ? ', з орендою по днях' : ''}</div></div>
        <div class="card kpi"><div class="v">${ads?.accounts ? money(adUah) : '—'}</div><div class="l">Реклама Meta${ads?.accounts ? ' (≈ у гривнях)' : ''}</div></div></div>
      <div class="grid g2" style="margin-top:12px">
        <div class="card"><h3>Витрати: оренда, зарплата та інше</h3>${exps.length ? `<table>${exps.map(e => `<tr><td>${esc(e.cat)}</td><td class="num">${money(e.amount)}</td></tr>`).join('')}<tr><td><b>Разом</b></td><td class="num"><b>${money(expTotal)}</b></td></tr></table>` : '<div class="muted">За цей період витрат у CRM немає</div>'}
          <p class="small muted">З розділу «Фінанси → Витрати»${rentM ? '; оренда рахується по днях, а не в день оплати' : '. Вкажіть оренду на місяць, щоб бачити її частку щодня'}. Бухгалтер, комуналка й інтернет теж діляться по днях; зарплата — з розділу «Зарплата». Реклама Meta окремо праворуч.</p>${rentForm}${costForm}</div>
        <div class="card"><h3>Реклама Meta</h3>${adsHtml}</div>
      </div>`;
  },
};
function nextOccurrence(iso) {
  const t = localDate(); const y = +t.slice(0, 4);
  let n = `${y}-${iso.slice(5)}`; if (n < t) n = `${y + 1}-${iso.slice(5)}`; return n;
}

/* ===== Стан системи ===== */
PAGES.status = {
  async backupKey() { const k = await q(sb.rpc('backup_key')); try { await navigator.clipboard.writeText(k); toast('Ключ скопійовано. Вставте його на GitHub у поле Secret'); } catch { window.prompt('Скопіюйте ключ:', k); } },
  async render(el) {
    el.innerHTML = `<div class="page-head"><h1>Стан системи</h1><button onclick="route()">${ic('refresh-cw', 'sm')} Оновити</button></div><div id="stb"><div class="empty">Завантаження…</div></div>`;
    const s = await q(sb.rpc('system_status'));
    const mins = t => t ? Math.round((new Date(s.now) - new Date(t)) / 60000) : null;
    const fl = s.flora, fm = fl ? mins(fl.at) : null;
    const rows = [];
    const add = (lvl, title, text, extra = '') => rows.push(`<div class="st-row"><span class="dot ${lvl}"></span><div class="bd"><b>${esc(title)}</b><div class="small ${lvl === 'bad' ? '' : 'muted'}" ${lvl === 'bad' ? 'style="color:var(--err)"' : ''}>${esc(text)}</div>${extra}</div></div>`);
    if (!fl) add('warn', 'Flora24', 'Синхронізація ще не запускалась.');
    else add(!fl.ok ? 'bad' : fm > 180 ? 'warn' : 'ok', 'Flora24', !fl.ok ? `Остання синхронізація ${fm} хв тому завершилась помилкою: ${fl.error || ''}` : `Оновлено ${fm} хв тому. Нових продажів: ${fl.sales_new}, оновлено: ${fl.sales_upd}, змін залишків: ${fl.stock_adj}, нових клієнтів: ${fl.clients_new}.`,
      fl.ok ? `<dl class="kv" style="margin-top:6px"><dt>Сьогодні у CRM</dt><dd>${fl.today?.sales ?? 0} продажів на ${money(fl.today?.revenue)}</dd><dt>Замовлень у роботі</dt><dd>${fl.open_orders ?? 0}</dd><dt>Склад (собівартість)</dt><dd>${money(fl.stock_value)}</dd>${fl.pending_details ? `<dt>Без позицій</dt><dd>${fl.pending_details} замовлень — довантажаться наступного разу</dd>` : ''}</dl>
        ${[...(fl.warnings || []), ...(fl.scraper_errors || [])].map(w => `<div class="note" style="margin-top:6px">${esc(w)}</div>`).join('')}` : '');
    // резервна копія (backup.sql): щоночі знімок у самій базі + копія в закритий репозиторій на GitHub
    const [bl, bg] = await Promise.all(['backup_local', 'backup'].map(k => sb.from('sync_log').select('created_at,ok,summary').eq('kind', k).order('id', { ascending: false }).limit(1).then(r => (r.data || [])[0])));
    const hrs = x => Math.round((new Date(s.now) - new Date(x.created_at)) / 3600000);
    const bpart = (x, name, none) => !x ? none : !x.ok ? `${name}: остання спроба (${dt(x.created_at)}) не вдалась — ${x.summary?.error || 'помилка'}` : `${name}: остання ${dt(x.created_at)}${hrs(x) > 36 ? ' — це більше доби тому' : ''}`;
    add((bl && !bl.ok) || (bg && !bg.ok) ? 'bad' : !bl || !bg || hrs(bl) > 36 || hrs(bg) > 36 ? 'warn' : 'ok', 'Резервна копія бази',
      `${bpart(bl, 'У самій базі (7 останніх ночей)', 'У самій базі: перша копія буде цієї ночі')}. ${bpart(bg, 'На GitHub', 'На GitHub: ще не налаштовано')}. Фото в копію не входять.`,
      isOwner() ? `<button class="s" style="margin-top:8px" onclick="PAGES.status.backupKey()">${ic('copy', 'sm')} Скопіювати ключ для копії на GitHub</button>` : '');
    (s.channels || []).forEach(c => { const pm = mins(c.last_poll); const polled = ['instagram', 'facebook'].includes(c.kind);
      add(!c.connected_at ? 'warn' : c.last_error ? 'bad' : polled && (pm === null || pm > 10) ? 'warn' : 'ok', c.name, !c.connected_at ? 'Канал не підключений.' : c.last_error ? 'Помилка: ' + c.last_error : polled ? `Працює. Остання перевірка нових повідомлень ${pm ?? '—'} хв тому.` : 'Підключено.'); });
    (s.cron || []).filter(j => +j.failed_24h > 0).forEach(j => add('warn', 'Фонове завдання «' + j.jobname + '»', `Невдалих запусків за добу: ${j.failed_24h}. Останній стан: ${j.last_status || '—'}.`));
    add(+s.failed_out_24h ? 'bad' : 'ok', 'Надсилання відповідей клієнтам', +s.failed_out_24h ? `Не надіслано за добу: ${s.failed_out_24h}.` : 'За добу всі відповіді надіслано.',
      (s.failed_out || []).map(f => `<div class="small">${dt(f.created_at)}, ${esc(f.name || '')}: ${esc(f.error || '')}</div>`).join(''));
    add(+s.needs_reply > 5 ? 'warn' : 'ok', 'Переписки', `Клієнтів чекають відповіді: ${s.needs_reply}.`);
    add(+s.errors_1h ? 'bad' : +s.errors_24h ? 'warn' : 'ok', 'Помилки в роботі CRM', `За останню годину: ${s.errors_1h}, за добу: ${s.errors_24h}.`,
      (s.errors || []).length ? `<div class="tw" style="margin-top:6px"><table>${s.errors.map(e => `<tr><td class="small" style="white-space:nowrap">${dt(e.created_at)}</td><td class="small">${esc(e.full_name || '')}</td><td class="small">${esc(e.page || '')}</td><td class="small">${esc(e.message)}</td></tr>`).join('')}</table></div>${isOwner() ? `<button class="s" style="margin-top:8px" onclick="PAGES.status.clearErrors()">${ic('trash-2', 'sm')} Очистити журнал</button>` : ''}` : '');
    const c = s.counts || {};
    $('#stb', el).innerHTML = `<div class="grid g2"><div class="card">${rows.join('')}</div>
      <div class="card"><h3>У базі</h3><dl class="kv"><dt>Продажів сьогодні</dt><dd>${s.today?.sales ?? 0} на ${money(s.today?.revenue)}</dd><dt>Товарів</dt><dd>${c.products}</dd><dt>Залишок на складі</dt><dd>${money(c.stock_value)}</dd><dt>Клієнтів</dt><dd>${c.clients}</dd><dt>Продажів усього</dt><dd>${c.sales}</dd><dt>Фото</dt><dd>${c.photos}</dd><dt>Співробітників з доступом</dt><dd>${c.staff}</dd></dl>
        <h3>Останні синхронізації з Flora24</h3>${(s.flora_log || []).map(l => `<div class="row small" style="padding:2px 0"><span class="dot ${l.ok ? 'ok' : 'bad'}"></span><span>${dt(l.created_at)}</span><span class="sp muted">${l.ok ? `продажів +${l.summary.sales_new}, оновлено ${l.summary.sales_upd}, залишків ${l.summary.stock_adj}` : esc(l.summary.error || 'помилка')}</span></div>`).join('') || '<div class="muted small">Ще не було</div>'}</div></div>`;
  },
  async clearErrors() { if (!(await confirmBox('Очистити журнал помилок?'))) return; await q(sb.from('client_errors').delete().gt('id', 0)); route(); },
};

/* ===== Налаштування ===== */
PAGES.settings = {
  tab: 'shops',
  async render(el) {
    const all = { shops: 'Магазини', entities: 'ФОП і реквізити', staff: 'Команда і доступи', channels: 'Переписки і помічник', suppliers: 'Постачальники', store: 'Онлайн-вітрина', other: 'Інше' };
    const tabs = Object.fromEntries(Object.entries(all).filter(([k]) => isOwner() || !['entities', 'staff'].includes(k)));
    if (!tabs[this.tab]) this.tab = 'shops';
    el.innerHTML = `<h1>Налаштування</h1><div class="tabs">${Object.entries(tabs).map(([k, v]) => `<button class="${this.tab === k ? 'on' : ''}" onclick="PAGES.settings.tab='${k}';route()">${v}</button>`).join('')}</div><div id="st"></div>`;
    const box = $('#st', el);
    await loadRefs();
    const edit = (t, id) => `<button class="s i" onclick="PAGES.settings.editRow('${t}','${id}')" aria-label="Редагувати">${ic('pencil', 'sm')}</button>`;
    if (this.tab === 'channels') return PAGES.channelsSettings(box);
    if (this.tab === 'shops') {
      box.innerHTML = `<div class="card"><div class="tw"><table><tr><th>Назва</th><th>Адреса</th><th>Телефон</th><th>Instagram</th><th></th></tr>
        ${S.shops.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.address)}</td><td>${esc(s.phone)}</td><td>${esc(s.instagram)}</td><td class="num">${edit('shops', s.id)}</td></tr>`).join('')}</table></div>
        <button class="p" style="margin-top:12px" onclick="PAGES.settings.editRow('shops')">${ic('plus', 'sm')} Магазин</button></div>`;
    }
    if (this.tab === 'entities') {
      box.innerHTML = `<div class="card"><p class="small muted" style="margin-top:0">ФОП використовуються для чеків, рахунків і посилань на оплату IBAN (стандарт НБУ).</p><div class="tw"><table><tr><th>ФОП</th><th>ІПН</th><th>IBAN</th><th>Магазин</th><th></th></tr>
        ${S.entities.map(s => `<tr><td>${esc(s.name)}${s.is_default ? ' <span class="tag">основний</span>' : ''}</td><td>${esc(s.tax_id)}</td><td class="small">${esc(s.iban)}</td><td>${esc(shopName(s.shop_id))}</td><td class="num">${edit('legal_entities', s.id)}</td></tr>`).join('')}</table></div>
        <button class="p" style="margin-top:12px" onclick="PAGES.settings.editRow('legal_entities')">${ic('plus', 'sm')} ФОП</button></div>`;
    }
    if (this.tab === 'suppliers') {
      box.innerHTML = `<div class="card"><div class="tw"><table><tr><th>Назва</th><th>Країна</th><th>Телефон</th><th>Дні замовлення</th><th></th></tr>
        ${S.suppliers.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.country)}</td><td>${esc(s.phone)}</td><td>${esc(s.order_days)}</td><td class="num">${edit('suppliers', s.id)}</td></tr>`).join('')}</table></div>
        <button class="p" style="margin-top:12px" onclick="PAGES.settings.editRow('suppliers')">${ic('plus', 'sm')} Постачальник</button></div>`;
    }
    if (this.tab === 'staff') {
      const invites = await q(sb.from('staff_invites').select('*').is('used_at', null).order('created_at', { ascending: false }));
      box.innerHTML = `<div class="card"><div class="row"><h3 class="sp" style="margin:0">Хто має доступ</h3><button class="p" onclick="PAGES.settings.invite()">${ic('user-plus', 'sm')} Додати доступ</button></div>
        <div class="tw" style="margin-top:8px"><table><tr><th>Ім'я</th><th>Email</th><th>Роль</th><th>Магазин</th><th>Доступ</th></tr>
        ${S.staff.map(s => `<tr><td><input value="${esc(s.full_name)}" onchange="PAGES.settings.staff('${s.id}','full_name',this.value)" aria-label="Ім'я"></td><td class="small">${esc(s.email)}</td>
          <td><select onchange="PAGES.settings.staff('${s.id}','role',this.value)" ${s.id === S.user.id ? 'disabled' : ''} aria-label="Роль">${optKV(ROLE, s.role)}</select></td>
          <td><select onchange="PAGES.settings.staff('${s.id}','shop_id',this.value||null)" aria-label="Магазин">${opt(S.shops, s.shop_id, 'name', 'Усі')}</select></td>
          <td><label class="small"><input type="checkbox" ${s.active ? 'checked' : ''} ${s.id === S.user.id ? 'disabled' : ''} onchange="PAGES.settings.staff('${s.id}','active',this.checked)"> ${s.active ? 'відкрито' : 'закрито'}</label></td></tr>`).join('')}</table></div>
        <p class="small muted">Власник бачить і змінює все. Директор — ${ROLE_HINT.director}. Адміністратор і флорист — ${ROLE_HINT.admin}. Кур'єр — ${ROLE_HINT.courier}.</p></div>
        ${invites.length ? `<div class="card" style="margin-top:12px"><h3>Запрошення, якими ще не скористались</h3>${invites.map(i => `<div class="row" style="padding:5px 0"><span class="sp"><b>${esc(i.full_name || i.email || 'Без імені')}</b> <span class="tag g">${ROLE[i.role]}</span> <span class="small muted">${i.email ? esc(i.email) + ', ' : ''}створено ${dd(i.created_at.slice(0, 10))}</span></span>
          <button class="s" onclick="PAGES.settings.showInvite('${i.token}')">${ic('link', 'sm')} Посилання</button><button class="s i d" onclick="PAGES.settings.delInvite('${i.token}')" aria-label="Скасувати">${ic('trash-2', 'sm')}</button></div>`).join('')}</div>` : ''}`;
      this._invites = invites;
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
        </form><button class="p" style="margin-top:12px" id="ss">Зберегти</button>
        <p class="small muted">Вітрина — сторінка <a href="store.html" target="_blank">store.html</a> поруч із CRM. На ній видно товари з позначкою «На вітрині» та готові букети з позначкою «На сайті». Замовлення потрапляють у розділ «Замовлення» з каналом «Сайт».</p></div>`;
      $('#ss').onclick = async () => { const f = formData($('#sf')); f.delivery_fee = num(f.delivery_fee); await PAGES.settings.saveSetting('store', f); };
    }
    if (this.tab === 'other') {
      const l = S.settings.loyalty || {}, c = S.settings.company || {};
      const ecs = await q(sb.from('expense_categories').select('*').order('name'));
      box.innerHTML = `<div class="grid g2"><div class="card"><h3>Програма лояльності</h3><div class="form">
        <label class="f">Нарахування бонусів, % від чеку<input id="la" type="number" step="0.1" value="${esc(l.accrual_pct ?? 0)}"></label>
        <label class="f">Макс. оплата бонусами, % чеку<input id="lm" type="number" value="${esc(l.max_pay_pct ?? 30)}"></label></div>
        <button class="p" style="margin-top:12px" onclick="PAGES.settings.saveSetting('loyalty',{accrual_pct:num($('#la').value),max_pay_pct:num($('#lm').value)})">Зберегти</button></div>
        <div class="card"><h3>Призначення платежу (IBAN)</h3><input id="pp" style="width:100%" value="${esc(c.payment_purpose)}">
        <button class="p" style="margin-top:12px" onclick="PAGES.settings.saveSetting('company',{...S.settings.company,payment_purpose:$('#pp').value})">Зберегти</button></div>
        <div class="card"><h3>Категорії товарів</h3>${S.cats.map(c => `<div class="row" style="padding:2px 0"><span class="sp">${esc(c.name)}</span><span class="small muted">${KIND[c.kind]}</span></div>`).join('')}
        <div class="row" style="margin-top:10px"><input id="nc" placeholder="Нова категорія" class="sp"><select id="nck" aria-label="Тип">${optKV(KIND, 'flower')}</select><button class="i" onclick="PAGES.settings.addCat()" aria-label="Додати">${ic('plus')}</button></div></div>
        <div class="card"><h3>Категорії витрат</h3><p class="small muted" style="margin-top:0">Позначені категорії не зменшують прибуток у звіті (видача власникам; списання, які вже враховані документами).</p>
        ${ecs.map(c => `<label class="row" style="padding:2px 0"><span class="sp">${esc(c.name)}</span><span class="small muted">не витрата</span><input type="checkbox" ${c.is_payout ? 'checked' : ''} onchange="q(sb.from('expense_categories').update({is_payout:this.checked}).eq('id','${c.id}')).then(()=>toast('Збережено'))"></label>`).join('')}
        <div class="row" style="margin-top:10px"><input id="ne" placeholder="Нова категорія" class="sp"><button class="i" onclick="PAGES.settings.addExpCat()" aria-label="Додати">${ic('plus')}</button></div></div></div>`;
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
      t === 'secret' ? `<label class="f">${l}<input name="${k}" type="password" autocomplete="off" placeholder="${id ? 'не змінювати — залиште порожнім' : ''}"></label>` :
      `<label class="f">${l}<input name="${k}" value="${esc(row[k])}"></label>`).join('')}</form>
      <div class="row" style="margin-top:14px"><button class="p" id="sv">Зберегти</button>${id ? `<span class="sp"></span><button class="d" id="dl">${ic('trash-2', 'sm')} Видалити</button>` : ''}</div>`);
    $('#sv', m.el).onclick = async () => {
      const f = formData(m.el);
      this.FIELDS[table].forEach(([k, , t]) => { if (t === 'secret' && !f[k]) delete f[k]; if (f[k] === '') f[k] = null; });
      if (!f.name) return toast('Вкажіть назву', 'err');
      if (f.iban) f.iban = f.iban.replace(/\s/g, '').toUpperCase();
      if (id) await q(sb.from(table).update(f).eq('id', id)); else await q(sb.from(table).insert(f));
      m.close(); toast('Збережено'); route();
    };
    if (id) $('#dl', m.el).onclick = async () => { if (await confirmBox('Видалити?', { ok: 'Видалити', danger: true })) { await q(sb.from(table).delete().eq('id', id)); m.close(); route(); } };
  },
  async staff(id, k, v) { await q(sb.from('profiles').update({ [k]: v }).eq('id', id)); toast('Збережено'); if (k === 'active') route(); },
  invite() {
    const m = modal('Додати доступ', `<p class="small muted" style="margin-top:0">Створіть посилання-запрошення і надішліть його людині. Вона сама придумає пароль і одразу потрапить у CRM з потрібною роллю.</p>
      <form class="form" id="inf"><label class="f">Ім'я та прізвище<input name="full_name" placeholder="Напр. Ірина Коваль"></label>
      <label class="f">Роль<select name="role" id="inr">${optKV({ director: ROLE.director, admin: ROLE.admin, florist: ROLE.florist, courier: ROLE.courier }, 'director')}</select></label>
      <label class="f">Email (необов'язково)<input name="email" type="email" placeholder="якщо вказати — запрошення спрацює лише для нього"></label></form>
      <div class="small muted" id="inh" style="margin-top:8px"></div>
      <div class="row" style="margin-top:14px"><span class="sp"></span><button class="p" id="ins">Створити запрошення</button></div>`);
    const hint = () => $('#inh', m.el).textContent = 'Що буде доступно: ' + ROLE_HINT[$('#inr', m.el).value] + '.';
    $('#inr', m.el).onchange = hint; hint();
    $('#ins', m.el).onclick = async () => {
      const f = formData($('#inf', m.el));
      const row = await q(sb.from('staff_invites').insert({ full_name: f.full_name || null, role: f.role, email: f.email ? f.email.toLowerCase() : null }).select().single());
      m.close(); await route(); this.showInvite(row.token, row);
    };
  },
  showInvite(token, row) {
    const i = row || (this._invites || []).find(x => x.token === token); if (!i) return;
    const url = location.origin + location.pathname + '?invite=' + token;
    const text = `${i.full_name ? i.full_name.split(' ')[0] + ', це' : 'Це'} ваш доступ до White Flo CRM (${ROLE[i.role].toLowerCase()}).\n1. Відкрийте посилання: ${url}\n2. Впишіть ${i.email ? 'пошту ' + i.email : 'свою пошту'} і придумайте пароль.\n3. Далі заходьте на ${location.origin + location.pathname} зі своєю поштою і паролем.`;
    const m = modal('Запрошення: ' + ROLE[i.role], `<p style="margin-top:0">Надішліть це посилання${i.full_name ? ' — ' + esc(i.full_name) : ''}. Воно одноразове і діє 30 днів.</p>
      <input readonly style="width:100%" value="${esc(url)}" onclick="this.select()">
      <div class="row" style="margin-top:10px"><button class="p" id="ic1">${ic('copy', 'sm')} Копіювати посилання</button><button id="ic2">${ic('message-circle', 'sm')} Копіювати повідомлення з інструкцією</button></div>
      <pre class="small muted" style="white-space:pre-wrap;font:inherit;font-size:12.5px;margin:12px 0 0">${esc(text)}</pre>`);
    $('#ic1', m.el).onclick = () => copy(url); $('#ic2', m.el).onclick = () => copy(text);
  },
  async delInvite(token) { if (await confirmBox('Скасувати запрошення? Посилання перестане працювати.', { ok: 'Скасувати запрошення', danger: true })) { await q(sb.from('staff_invites').delete().eq('token', token)); route(); } },
  async saveSetting(key, value) { await q(sb.from('settings').upsert({ key, value })); S.settings[key] = value; toast('Збережено'); },
  async addCat() { const n = $('#nc').value.trim(); if (!n) return; await q(sb.from('categories').insert({ name: n, kind: $('#nck').value })); route(); },
  async addExpCat() { const n = $('#ne').value.trim(); if (!n) return; await q(sb.from('expense_categories').insert({ name: n })); route(); },
};

document.addEventListener('DOMContentLoaded', () => {
  if (CFG.SUPABASE_URL.includes('YOUR-PROJECT')) { $('#root').innerHTML = '<div class="login card"><h1>Налаштування</h1><p>Впишіть адресу та ключ Supabase у файл <b>config.js</b>.</p></div>'; return; }
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT') { S.user = S.profile = null; renderLogin(); }
    if (ev === 'PASSWORD_RECOVERY') { App.recovering = true; renderNewPassword(); }
  });
  if (/type=recovery/.test(location.hash)) App.recovering = true;
  boot();
});
