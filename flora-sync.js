/* White Flo CRM · знімок із Flora24
   Запускається у вкладці my.flora24.online, де користувач уже увійшов.
   Читає лише те, що сторінки Flora24 показують на екрані (таблиці і картки), нічого в Flora24 не змінює
   і передає знімок у CRM (функція flora_sync). Ключ синхронізації передається під час запуску:
     window.__floraSyncStart('<ключ>')            — звичайний запуск
     window.__floraSyncStart('<ключ>', {maxDetails: 300})
   Стан: window.__floraSync = { status: 'running' | 'done' | 'login' | 'error', step, result, errors, log } */
(() => {
  'use strict';
  const API = 'https://pbmnwhuxtjwnbchemtml.supabase.co/rest/v1/rpc/';
  const ANON = 'sb_publishable_WeUH7vq8Q_jXNXbOWyVbbA_MsH5Eydp';
  const S = window.__floraSync = window.__floraSync && window.__floraSync.status === 'running'
    ? window.__floraSync : { status: 'idle', step: '', log: [], errors: [], result: null };
  // Таймери сторінки у фоновій вкладці сповільнюються до 1 разу на секунду, тому паузи рахує окремий потік (Worker)
  const mkSleep = () => { try {
    const w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' })));
    const cb = new Map(); let id = 0; w.onmessage = e => { const f = cb.get(e.data); cb.delete(e.data); if (f) f(); };
    return ms => new Promise(r => { cb.set(++id, r); w.postMessage([id, ms]); });
  } catch (e) { return ms => new Promise(r => setTimeout(r, ms)); } };
  const sleep = window.__fsSleep = window.__fsSleep || mkSleep();
  const log = m => { S.step = m; S.log.push(new Date().toTimeString().slice(0, 8) + ' ' + m); if (S.log.length > 200) S.log.shift(); };
  const fail = (where, e) => { S.errors.push(where + ': ' + (e && e.message || e)); log('! ' + where + ': ' + (e && e.message || e)); };

  /* ---------- розбір тексту ---------- */
  const clean = s => String(s == null ? '' : s).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const en = s => { const m = clean(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };          // 12,050.5
  const uah = s => { const m = clean(s).match(/(-?[\d,]+(?:\.\d+)?)\s*грн/); return m ? parseFloat(m[1].replace(/,/g, '')) : null; }; // «40 грн +151%»
  const dec = s => { const m = clean(s).replace(/ /g, '').replace(',', '.').match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; }; // 1 200,50
  const DATE_EN = /^[A-Z][a-z]{2,8} \d{1,2}, \d{4},? \d{1,2}:\d{2}\s?[AP]M$/;
  const iso = s => { s = clean(s); if (!DATE_EN.test(s)) return null; const d = new Date(s.replace(/(\d{4}),/, '$1')); return isNaN(d) ? null : d.toISOString(); };
  const pad = n => String(n).padStart(2, '0');
  const localDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const UK_M = { 'січ': 0, 'лют': 1, 'бер': 2, 'кві': 3, 'тра': 4, 'чер': 5, 'лип': 6, 'сер': 7, 'вер': 8, 'жов': 9, 'лис': 10, 'гру': 11 };
  const ukDate = s => { // «10 груд. 2026 р., 18:16»
    const m = clean(s).match(/^(\d{1,2})\s+([а-яіїєґ]{3})[а-яіїєґ.]*\s+(\d{4})(?:\s*р\.?)?,?\s*(\d{1,2}):(\d{2})/i);
    if (!m || UK_M[m[2].toLowerCase()] === undefined) { const i = iso(s); if (!i) return null; const d = new Date(i); return { iso: i, date: localDay(d), time: pad(d.getHours()) + ':' + pad(d.getMinutes()) }; }
    const d = new Date(+m[3], UK_M[m[2].toLowerCase()], +m[1], +m[4], +m[5]);
    return { iso: d.toISOString(), date: localDay(d), time: pad(d.getHours()) + ':' + pad(d.getMinutes()) };
  };
  const isPhone = s => /^\+?[\d\s()\-]{9,20}$/.test(clean(s)) && clean(s).replace(/\D/g, '').length >= 9;
  const normPhone = s => { let d = clean(s).replace(/\D/g, ''); if (d.length === 10 && d[0] === '0') d = '38' + d; if (d.length === 9) d = '380' + d; return d.length >= 10 ? '+' + d : null; };
  const hash = str => { let h1 = 0x811c9dc5, h2 = 0x1b873593; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13); } return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36); };

  /* ---------- правила магазину ---------- */
  // позначки замовлення → канал і бренд (перше правило, що збіглося, — канал; перше з брендом — бренд)
  const CH = [
    [/second|^б\/у|^бу(\s|$)/i, 'second_flowers', 'Second Flowers'],
    [/telegram|телеграм/i, 'telegram'],
    [/viber|вайбер/i, 'viber'],
    [/white\s*flo/i, 'instagram', 'White Flo'],
    [/broom/i, 'instagram', 'Broom Room Flowers'],
    [/^жк$|офлайн|offline|магазин/i, 'offline'],
    [/сайт|site/i, 'site'],
    [/уклон|uklon|маркетплейс|glovo/i, 'other'],
    [/дзвінок|телефон/i, 'phone'],
  ];
  // справжнє фото товару чи букета; логотип Flora24, який вона показує замість відсутнього фото, не беремо
  const realImg = im => { const src = im ? (im.currentSrc || im.getAttribute('src') || '') : ''; return /^https:\/\//.test(src) && !/logo|placeholder|no[-_]?image/i.test(src) && !src.startsWith(location.origin + '/') ? src : null; };
  const channelOf = labels => { let channel = null, brand = null; for (const [re, ch, br] of CH) if (labels.some(l => re.test(l))) { channel = channel || ch; brand = brand || br || null; } return { channel, brand }; };
  const pmOne = s => /cash|готів|налич/i.test(s) ? 'cash' : /terminal|термінал/i.test(s) ? 'terminal' : /посилан|link/i.test(s) ? 'link' : /iban|рахун|безгот/i.test(s) ? 'iban' : /карт|card/i.test(s) ? 'card' : 'other';
  const pmOf = t => { const parts = clean(t).split(',').map(clean).filter(x => x && x !== '—'); if (!parts.length) return 'other'; const set = [...new Set(parts.map(pmOne))]; return set.length === 1 ? set[0] : 'mixed'; };
  const accCode = a => /рит|харадж/i.test(a) ? 'k' : /саш|юдін|юдин/i.test(a) ? 'y' : null;   // рахунок Flora24 → ФОП у CRM (літера посилання)
  const accMethod = a => /готів|сейф|каса|інкас|инкас/i.test(a) ? 'cash' : accCode(a) ? 'iban' : 'cash';
  // категорії, які не є витратою для звіту про прибуток: видача власникам; «Списання товарів» уже враховано документами списання
  const isPayout = c => /видача власник|інкасац|инкасац|дивіденд|списання товар|коригування рахунку/i.test(c);

  /* ---------- сторінки Flora24 ---------- */
  const mainEl = () => document.querySelector('main') || document.body;
  const footInfo = () => { const m = mainEl().innerText.match(/Showing:\s*([\d,]+)\s*of\s*([\d,]+)\s*([^\n]*)/); return m ? { shown: en(m[1]), total: en(m[2]), noun: clean(m[3]) } : null; };
  const pager = () => { const els = [...document.querySelectorAll('div')].filter(d => /^Showing:/.test((d.innerText || '').trim()) && d.querySelector('button[role=combobox]')); els.sort((a, b) => a.innerText.length - b.innerText.length); return els[0] || null; };
  const navBtns = () => { const f = pager(); return f ? [...f.querySelectorAll('button')].filter(b => b.getAttribute('role') !== 'combobox') : []; };
  // таблиця самої сторінки (без календаря з відкритого меню вибору періоду, який теж є таблицею)
  const outPop = el => !el.closest('[data-radix-popper-content-wrapper], [role=dialog]');
  const trs = () => [...document.querySelectorAll('table tbody tr')].filter(outPop);
  const sig = () => { const t = trs(); return t.length + '|' + clean(t[0] && t[0].innerText).slice(0, 120) + '|' + clean(t[t.length - 1] && t[t.length - 1].innerText).slice(0, 120); };
  const key = (el, k) => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })); el.dispatchEvent(new KeyboardEvent('keyup', { key: k, code: k, bubbles: true })); };
  const settle = async (ms = 6000) => { // чекаємо, поки таблиця перестане змінюватись
    let last = '', same = 0; const t0 = Date.now();
    while (Date.now() - t0 < ms) { await sleep(180); const s = sig() + '|' + ((footInfo() || {}).shown || ''); if (s === last) { if (++same >= 3) return true; } else { same = 0; last = s; } }
    return false;
  };
  const waitChange = async (old, ms = 9000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { await sleep(150); if (sig() !== old) { await settle(3000); return true; } } return false; };
  const loggedOut = () => /login|sign-?in|auth/i.test(location.pathname) || (!!document.querySelector('input[type=password]') && !document.querySelector('main table'));

  const go = async (path, nounRe, ms = 20000) => {
    history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      await sleep(250);
      if (loggedOut()) throw new Error('LOGIN');
      const f = footInfo();
      if (location.pathname === path && f && (!nounRe || nounRe.test(f.noun))) { await settle(); return true; }
    }
    return false;
  };
  const goDetail = async (path, readyRe, ms = 12000) => {
    history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { await sleep(200); if (loggedOut()) throw new Error('LOGIN'); if (location.pathname === path && readyRe.test(mainEl().innerText)) { await sleep(250); return true; } }
    return false;
  };
  const setPageSize = async (size = 100) => {
    const f = pager(); if (!f) return false;
    const trg = f.querySelector('button[role=combobox]');
    if (clean(trg.innerText) === String(size)) return true;
    const before = sig();
    trg.focus(); key(trg, 'ArrowDown');
    let opt = null;
    for (let i = 0; i < 15 && !opt; i++) { await sleep(120); opt = [...document.querySelectorAll('[role=option]')].find(o => clean(o.innerText) === String(size)); }
    if (!opt) { key(document.activeElement || document.body, 'Escape'); return false; }
    opt.focus(); await sleep(80); key(opt, 'Enter');
    for (let i = 0; i < 40; i++) { await sleep(150); const t = pager() && pager().querySelector('button[role=combobox]'); if (t && clean(t.innerText) === String(size) && !document.querySelector('[role=option]')) break; }
    await waitChange(before, 4000); await settle();
    return true;
  };
  const firstPage = async () => { for (let i = 0; i < 80; i++) { const [prev] = navBtns(); if (!prev || prev.disabled) return; const s = sig(); prev.click(); if (!(await waitChange(s))) return; } };
  const heads = () => [...document.querySelectorAll('table thead th')].filter(outPop).map(th => clean(th.innerText));
  // читає всі сторінки списку; mapRow(tds, tr, H) → рядок або null
  const readAll = async (mapRow, { uniq, maxPages = 60 } = {}) => {
    const out = [], seen = new Set();
    for (let page = 0; page < maxPages; page++) {
      const H = heads();
      for (const tr of trs()) {
        const tds = [...tr.querySelectorAll('td')]; if (tds.length < Math.max(2, H.length - 1)) continue;
        const cell = name => { const i = H.indexOf(name); return i >= 0 && tds[i] ? clean(tds[i].innerText) : ''; };
        const row = mapRow(cell, tr, tds, H); if (!row) continue;
        if (uniq) { const k = uniq(row); if (seen.has(k)) continue; seen.add(k); }
        out.push(row);
      }
      const [, next] = navBtns(); if (!next || next.disabled) break;
      const s = sig(); next.click(); if (!(await waitChange(s))) { fail('pager', 'сторінка ' + (page + 2) + ' не завантажилась'); break; }
    }
    return out;
  };
  // Період списку: за замовчуванням той, що Flora24 показує сама (зазвичай місяць).
  // opts.range у __floraSyncStart — назва готового періоду Flora24, напр. 'Current Year' (для повного довантаження історії).
  let RANGE = null;
  const rangeBtn = () => [...mainEl().querySelectorAll('button')].find(b => /\d{4}\s*-\s*[A-Z]/.test(clean(b.innerText)));
  const setRange = async label => {
    const btn = rangeBtn(); if (!btn) return false;
    const before = sig(), was = clean(btn.innerText);
    btn.click();
    let opt = null;
    for (let i = 0; i < 25 && !opt; i++) { await sleep(120); opt = [...document.querySelectorAll('[data-radix-popper-content-wrapper] button, [role=dialog] button')].find(b => clean(b.innerText) === label); }
    if (!opt) { key(document.activeElement || document.body, 'Escape'); fail('range', 'не знайдено період «' + label + '»'); return false; }
    opt.click(); await sleep(300);
    if (document.querySelector('[data-radix-popper-content-wrapper]')) { key(document.activeElement || document.body, 'Escape'); await sleep(200); }
    if (clean((rangeBtn() || {}).innerText || '') !== was) await waitChange(before, 12000);
    await settle(); return true;
  };
  // Flora24 запам'ятовує сторінку списку (курсор «after» у своїх налаштуваннях вигляду *-query).
  // Якщо він лишився від попереднього проходу, таблиця відкривається порожньою — скидаємо його перед читанням.
  const resetPager = () => { for (const k of Object.keys(localStorage)) if (/-query$/.test(k)) try {
    const v = JSON.parse(localStorage.getItem(k)); if (v && v.query && ('after' in v.query || 'before' in v.query)) { delete v.query.after; delete v.query.before; localStorage.setItem(k, JSON.stringify(v)); } } catch (e) {} };
  const list = async (path, nounRe, mapRow, opts = {}) => {
    resetPager();
    if (!(await go(path, nounRe))) throw new Error('сторінка ' + path + ' не відкрилась');
    if (RANGE) { await firstPage(); await setRange(RANGE); }
    await setPageSize(100); await firstPage(); await settle();
    const rows = await readAll(mapRow, opts);
    const f = footInfo() || {};
    const range = clean(([...mainEl().querySelectorAll('button')].map(b => clean(b.innerText)).find(t => /\d{4}\s*-\s*[A-Z]/.test(t)) || ''));
    let from = null; if (range) { const d = new Date(range.split(/\s+-\s+/)[0]); if (!isNaN(d)) from = d; }
    return { rows, total: f.total == null ? null : f.total, range, from };
  };

  /* ---------- картка замовлення ---------- */
  const TL = ['Created', 'Paid', 'Assembled', 'Shipped', 'Completed', 'Canceled', 'Refunded'];
  const parseOrder = text => {
    const L = text.split('\n').map(clean);
    const o = { items: [], timeline: {} };
    L.forEach((t, i) => { if (TL.includes(t)) { for (let j = i + 1; j < Math.min(i + 3, L.length); j++) { if (L[j]) { const d = iso(L[j]); if (d) o.timeline[t] = d; break; } } } });
    const s = L.indexOf('Order Items'); let e = -1;
    if (s >= 0) { for (let i = s + 1; i < L.length; i++) if (L[i] === 'Total') { e = i; break; } }
    if (s >= 0 && e > s) {
      let last = null;
      for (let i = s + 1; i < e; i++) {
        const t = L[i]; if (!t || t === 'Markup') continue;
        const m = t.match(/^(-?\d[\d,]*(?:\.\d+)?)\s*[xх×]\s*(-?\d[\d,]*(?:\.\d+)?)\s*грн(?:\s*-\s*([\d,]+(?:\.\d+)?)\s*грн)?$/i);
        if (m && last) { o.items.push({ name: last, qty: en(m[1]), price: en(m[2]), disc: m[3] ? en(m[3]) : 0 }); last = null; continue; }
        if (/^-?[\d,]+(?:\.\d+)?\s*грн$/.test(t)) continue;
        last = t;
      }
      for (let i = e + 1; i < L.length; i++) if (L[i]) { o.total = uah(L[i]); break; }
    }
    const c = L.indexOf('Comment');
    if (c >= 0) { const parts = []; for (let i = c + 1; i < L.length; i++) { if (['Order reminder', 'Receipts', 'Add', 'Command Palette'].includes(L[i])) break; if (L[i]) parts.push(L[i]); } o.comment = parts.join('\n').slice(0, 1500); }
    return o;
  };
  const HEADS = ['Delivery time', 'Pickup time', 'Recipient', 'Address', 'Delivery notes', 'Open in Google Maps', 'Notes'];
  const parseDelivery = (text, tabName) => {
    const L = text.split('\n').map(clean).filter(Boolean); const at = k => L.indexOf(k);
    const o = { type: /pickup/i.test(tabName) || at('Pickup time') >= 0 ? 'pickup' : 'delivery' };
    let i = at('Recipient');
    if (i >= 0) { const a = L[i + 1], b = L[i + 2]; if (a && !HEADS.includes(a)) { if (isPhone(a)) o.phone = normPhone(a); else { o.recipient = a.slice(0, 120); if (b && isPhone(b)) o.phone = normPhone(b); } } }
    i = at('Address');
    if (i >= 0) { const parts = []; for (let j = i + 1; j < L.length; j++) { if (HEADS.includes(L[j])) break; parts.push(L[j]); } o.address = parts.join(', ').slice(0, 400); }
    i = at('Delivery notes'); if (i < 0) i = at('Notes');
    if (i >= 0) o.notes = L.slice(i + 1).filter(x => !HEADS.includes(x)).join(' ').slice(0, 600);
    if (o.type === 'delivery' && !o.address && !o.recipient) o.type = null;
    return o;
  };
  const parseCustomer = text => {
    if (/No customer assigned/i.test(text)) return null;
    const L = text.split('\n').map(clean).filter(Boolean); if (!L.length) return null;
    const ph = L.find(isPhone); const name = L.find(x => !isPhone(x) && !/^(Customer|Name|Phone|Bonuses|Edit|Remove|Open)/i.test(x));
    return name || ph ? { name: name ? name.slice(0, 120) : null, phone: ph ? normPhone(ph) : null } : null;
  };
  const tabPanel = async name => {
    const b = [...document.querySelectorAll('[role=tab]')].find(x => clean(x.innerText) === name); if (!b) return null;
    b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.click(); b.focus();
    for (let i = 0; i < 12; i++) { await sleep(120); if (b.getAttribute('aria-selected') === 'true') break; }
    await sleep(350);
    const p = [...document.querySelectorAll('[role=tabpanel]')].filter(x => x.offsetParent !== null || x.getAttribute('data-state') === 'active');
    return p.map(x => x.innerText).join('\n');
  };
  const orderDetail = async (row, active) => {
    if (!(await goDetail(row.href, new RegExp('#' + row.n + '\\b[\\s\\S]*Order Items')))) return null;
    const d = parseOrder(mainEl().innerText);
    if (active) {
      const tabs = [...document.querySelectorAll('[role=tab]')].map(x => clean(x.innerText));
      const dn = tabs.find(t => /^(Delivery|Pickup)$/i.test(t));
      if (dn) { const t = await tabPanel(dn); if (t != null) d.delivery = parseDelivery(t, dn); }
      if (tabs.includes('Customer')) { const t = await tabPanel('Customer'); if (t != null) d.customer = parseCustomer(t); }
    }
    return d;
  };
  // таблиця позицій у картці списання / приходу
  const docItems = () => {
    const tb = [...mainEl().querySelectorAll('table')].find(t => { const h = [...t.querySelectorAll('thead th')].map(x => clean(x.innerText)); return h.includes('Product') && h.some(x => /Quantity|Qty/i.test(x)); });
    if (!tb) return null;
    const H = [...tb.querySelectorAll('thead th')].map(x => clean(x.innerText));
    const iP = H.indexOf('Product'), iQ = H.findIndex(x => /Quantity|Qty/i.test(x));
    let iC = H.findIndex(x => /^(Cost Price|Cost|Purchase Price)$/i.test(x)); if (iC < 0) iC = H.findIndex(x => /price/i.test(x));
    const out = [];
    for (const tr of tb.querySelectorAll('tbody tr')) {
      const tds = [...tr.querySelectorAll('td')]; if (tds.length <= Math.max(iP, iQ)) continue;
      const name = (tds[iP].innerText || '').split('\n').map(clean).filter(Boolean)[0]; if (!name || /^Total:?$/i.test(name)) continue;
      const qty = dec(tds[iQ].innerText); if (qty == null) continue;
      out.push({ name, qty, cost: iC >= 0 && tds[iC] ? dec(tds[iC].innerText) : null });
    }
    return out;
  };

  /* ---------- CRM ---------- */
  const rpc = async (fn, body) => {
    const r = await fetch(API + fn, { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + ANON, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const t = await r.text(); if (!r.ok) throw new Error('CRM ' + fn + ': ' + r.status + ' ' + t.slice(0, 300));
    return t ? JSON.parse(t) : null;
  };

  /* ---------- головний сценарій ---------- */
  const FINAL = ['Completed', 'Canceled', 'Refunded'];
  async function run(keyStr, opts) {
    const maxDetails = opts.maxDetails == null ? 40 : opts.maxDetails;
    const maxDocs = opts.maxDocs == null ? 12 : opts.maxDocs;
    RANGE = opts.range || null;
    const only = opts.only || null;                       // напр. ['orders','stock'] — лише ці розділи
    const want = k => !only || only.includes(k);
    const P = { v: 2, at: new Date().toISOString(), errors: S.errors };
    if (loggedOut()) { S.status = 'login'; return; }
    log('Стан CRM'); const st = await rpc('flora_state', { p_key: keyStr });
    const known = st.orders || {}, docs = st.docs || {};
    if (!(await go('/orders', /order/i))) {
      S.status = loggedOut() ? 'login' : 'error';
      S.error = 'Flora24 не показує список замовлень: потрібен вхід або змінилась сторінка / мова інтерфейсу (потрібна англійська)';
      log(S.error); return;
    }

    if (want('orders')) try {
      log('Замовлення: список');
      try { const v = JSON.parse(localStorage.getItem('orders-column-visibility') || '{}'); if (!(v.labels && v.discount && v.paymentMethods && v.customer)) { localStorage.setItem('orders-column-visibility', JSON.stringify({ ...v, labels: true, discount: true, paymentMethods: true, customer: true })); if (location.pathname === '/orders') await go('/products', /product/i); } } catch (e) {}
      const idxOf = (H, name) => H.indexOf(name);
      const L = await list('/orders', /order/i, (cell, tr, tds, H) => {
        const n = cell('#'); if (!/^[A-Za-z0-9-]*\d[A-Za-z0-9-]*$/.test(n)) return null;   // старі замовлення мають номери на кшталт BR-WF-172
        const a = tr.querySelector('a[href^="/orders/"]');
        const li = idxOf(H, 'Labels');
        const labels = li >= 0 && tds[li] ? [...new Set([...tds[li].querySelectorAll('[data-slot=badge]')].map(b => clean(b.innerText)).filter(Boolean))].sort() : [];
        const due = ukDate(cell('Delivery'));
        const cu = cell('Customer'), pay = cell('Payment Methods');
        const r = { n, href: a ? a.getAttribute('href') : null, status: cell('Status'), total: uah(cell('Total')) || 0, discount: Math.abs(uah(cell('Discount')) || 0),
          created: iso(cell('Created')), paid: iso(cell('Paid')), due: due && due.iso, due_date: due && due.date, due_time: due && due.time,
          pay: pay === '—' ? '' : pay, pm: pmOf(pay), labels, customer: cu && cu !== '—' ? cu : null, ...channelOf(labels) };
        // мітки й способи оплати Flora24 віддає у випадковому порядку: у відбитку вони відсортовані
        r.fp = [r.status, r.total, r.paid, r.due, r.pay.split(/\s*[,;\n]\s*/).filter(Boolean).sort().join(', '), labels.join('+'), r.customer, r.discount].join('|');
        return r;
      }, { uniq: r => r.n });
      const hasCols = ['Labels', 'Payment Methods', 'Discount', 'Customer'].filter(h => !heads().includes(h));
      if (hasCols.length) fail('orders', 'немає колонок: ' + hasCols.join(', '));
      P.orders = { rows: L.rows, total: L.total, complete: L.total != null && L.rows.length === L.total, range: L.range, from: L.from ? L.from.toISOString() : null };
      log('Замовлення: ' + L.rows.length + ' із ' + L.total);

      // картки: нові, змінені, без позицій і всі незавершені
      const need = L.rows.filter(r => r.href && (!known[r.n] || known[r.n][0] !== r.fp || !known[r.n][1] || !FINAL.includes(r.status)));
      need.sort((a, b) => (FINAL.includes(a.status) ? 1 : 0) - (FINAL.includes(b.status) ? 1 : 0) || (parseInt(b.n.replace(/\D+/g, '')) || 0) - (parseInt(a.n.replace(/\D+/g, '')) || 0));
      P.details = {}; let done = 0;
      for (const r of need.slice(0, maxDetails)) {
        try { S.step = 'Замовлення №' + r.n + ' (' + (++done) + '/' + Math.min(need.length, maxDetails) + ')'; const d = await orderDetail(r, !FINAL.includes(r.status)); if (d) P.details[r.n] = d; else fail('order ' + r.n, 'картка не відкрилась'); }
        catch (e) { if (e.message === 'LOGIN') throw e; fail('order ' + r.n, e); }
      }
      P.details_left = Math.max(0, need.length - maxDetails);
      log('Картки замовлень: ' + Object.keys(P.details).length + (P.details_left ? ' (ще ' + P.details_left + ' наступного разу)' : ''));
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('orders', e); }

    if (want('tx')) try {
      log('Рахунки: оплати замовлень');
      const L = await list('/finances/transactions', /transaction/i, cell => {
        const c = cell('Comment'); const m = c.match(/замовлення\s*#(\d+)/i); if (!m) return null;
        const fee = (c.match(/Комісія:\s*([\d.,]+)/i) || [])[1];
        return { n: m[1], at: iso(cell('Date')), amount: uah(cell('Amount')) || 0, fee: fee ? en(fee) : 0, code: accCode(cell('Account')), refund: /поверн/i.test(c) };
      });
      P.tx = { rows: L.rows };
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('tx', e); }

    if (want('products')) try {
      log('Товари');
      const L = await list('/products', /product/i, (cell, tr) => { const name = cell('Name'); if (!name) return null; const cat = cell('Category');
        const im = tr.querySelector('img');      // фото товару: адреса картинки, яку показує сама сторінка
        return { name, category: cat && cat !== '—' ? cat : null, cost: uah(cell('Cost')) || 0, price: uah(cell('Price')) || 0, photo: realImg(im) }; });
      P.products = { rows: L.rows, complete: L.total != null && L.rows.length === L.total };
      log('Товари: ' + L.rows.length + ' із ' + L.total);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('products', e); }

    let bqCost = {};
    if (want('stock')) try {
      log('Залишки');
      const L = await list('/inventories', /inventor/i, cell => { const name = cell('Product'); if (!name) return null; return { name, qty: en(cell('Qty')) || 0, cost: uah(cell('Production Cost')) }; });
      const prodNames = new Set(((P.products || {}).rows || []).map(r => r.name.toLowerCase()));
      L.rows.forEach(r => { if (!prodNames.has(r.name.toLowerCase()) && r.cost != null) bqCost[r.name] = r.cost; });
      P.stock = { rows: L.rows.filter(r => r.qty !== 0).map(r => ({ name: r.name, qty: r.qty })), complete: L.total != null && L.rows.length === L.total, scanned: L.rows.length };
      P.bq_costs = bqCost;
      log('Залишки: ' + L.rows.length + ' із ' + L.total + ', ненульових ' + P.stock.rows.length);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('stock', e); }

    if (want('bouquets')) try {
      log('Букети на вітрині');
      if (!(await go('/compositions', /composition/i))) throw new Error('сторінка не відкрилась');
      await setPageSize(100); await settle();
      const rows = [];
      for (const h of mainEl().querySelectorAll('h3')) {
        const box = h.parentElement, card = box && box.parentElement; if (!box || !/грн/.test(box.innerText)) continue;
        const lines = box.innerText.split('\n').map(clean).filter(Boolean);
        const img = card && card.querySelector('img');
        const name = clean(h.innerText); const qty = lines.length > 2 ? en(lines[lines.length - 1]) : 1;
        rows.push({ name, price: uah(lines.find(x => /грн/.test(x))) || 0, qty: qty == null ? 1 : qty, img: realImg(img), cost: bqCost[name] == null ? 0 : bqCost[name] });
      }
      const f = footInfo() || {};
      P.bouquets = { rows, complete: f.total != null && rows.length === f.total };
      log('Букети: ' + rows.length + ' із ' + f.total);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('bouquets', e); }

    if (want('customers')) try {
      log('Клієнти');
      const L = await list('/marketing/customers', /customer/i, cell => { const name = cell('Name'); if (!name) return null; const ph = cell('Phone'); return { name, phone: ph && ph !== '—' ? normPhone(ph) : null, bonuses: uah(cell('Bonuses')) || 0 }; });
      P.customers = { rows: L.rows, complete: L.total != null && L.rows.length === L.total };
      log('Клієнти: ' + L.rows.length + ' із ' + L.total);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('customers', e); }

    if (want('expenses')) try {
      log('Витрати');
      const cnt = {};
      const L = await list('/finances/expenses', /expense/i, cell => {
        const at = iso(cell('Date')); const amount = Math.abs(uah(cell('Amount')) || 0); if (!at || !amount) return null;
        const category = cell('Category'), account = cell('Financial Account'), cm = cell('Comment');
        const base = [at, amount, category, cm === '—' ? '' : cm].join('|'); cnt[base] = (cnt[base] || 0) + 1;
        return { ref: 'F24E:' + hash(base + '#' + cnt[base]), at, date: localDay(new Date(at)), amount, category: category && category !== '—' ? category : 'Інше',
          method: accMethod(account), comment: cm === '—' ? '' : cm, payout: isPayout(category) };
      });
      P.expenses = { rows: L.rows, complete: L.total != null && L.rows.length === L.total, from: L.from ? localDay(L.from) : null };
      log('Витрати: ' + L.rows.length + ' із ' + L.total);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('expenses', e); }

    const docList = async (kind, path, nounRe, mapRow) => {
      const L = await list(path, nounRe, (cell, tr) => { const a = tr.querySelector('a[href^="' + path + '/"]'); if (!a) return null; const href = a.getAttribute('href'); const r = mapRow(cell); if (!r) return null; r.id = href.split('/').pop(); r.href = href; r.fp = [r.status, r.total, r.at, r.comment || ''].join('|'); return r; }, { uniq: r => r.id });
      let n = 0;
      for (const r of L.rows) {
        if (r.status !== 'Finished' || docs[kind + ':' + r.id] === r.fp || n >= maxDocs) continue;
        try { S.step = (kind === 'waste' ? 'Списання ' : 'Прихід ') + (++n); if (await goDetail(r.href, /Product/)) { await sleep(300); r.items = docItems(); } }
        catch (e) { if (e.message === 'LOGIN') throw e; fail(kind + ' ' + r.id, e); }
      }
      L.rows.forEach(r => delete r.href);
      return { rows: L.rows, complete: L.total != null && L.rows.length === L.total, from: L.from ? L.from.toISOString() : null };
    };
    if (want('wastes')) try {
      log('Списання');
      P.wastes = await docList('waste', '/wastes', /waste/i, cell => { const at = iso(cell('Date')); if (!at) return null; const c = cell('Comments'); return { at, reason: cell('Reason'), comment: c === '—' ? '' : c, status: cell('Status'), total: uah(cell('Total')) || 0 }; });
      log('Списання: ' + P.wastes.rows.length);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('wastes', e); }
    if (want('supplies')) try {
      log('Приходи');
      P.supplies = await docList('supply', '/supplies', /suppl/i, cell => { const at = iso(cell('Supply Date')); if (!at) return null; const c = cell('Comment'); return { at, supplier: cell('Supplier'), comment: c === '—' ? '' : c, status: cell('Status'), total: uah(cell('Total')) || 0 }; });
      log('Приходи: ' + P.supplies.rows.length);
    } catch (e) { if (e.message === 'LOGIN') throw e; fail('supplies', e); }

    if (opts.dry) { S.payload = P; S.status = 'done'; log('Пробний запуск — у CRM нічого не відправлено'); return; }
    log('Відправка в CRM');
    S.result = await rpc('flora_sync', { p_key: keyStr, p: P });
    S.result.details_left = P.details_left || 0;
    S.status = S.result && S.result.ok ? 'done' : 'error';
    log(S.result && S.result.ok ? 'Готово' : 'CRM повернула помилку: ' + (S.result && S.result.error));
    try { await go('/orders', /order/i, 8000); } catch (e) {}
  }

  window.__floraSyncStart = (keyStr, opts = {}) => {
    if (S.status === 'running') return 'already running: ' + S.step;
    Object.assign(S, { status: 'running', step: 'start', log: [], errors: [], result: null, payload: null, t0: Date.now() });
    run(keyStr, opts).catch(e => { if (e && e.message === 'LOGIN') { S.status = 'login'; log('Flora24 просить увійти'); } else { S.status = 'error'; S.error = String(e && e.message || e); log('Помилка: ' + S.error); } })
      .finally(() => { S.took = Math.round((Date.now() - S.t0) / 1000); });
    return 'started';
  };
  // коротко для перевірки з сесії
  window.__floraSyncTest = { parseOrder, parseDelivery, parseCustomer, ukDate, iso, uah, en, dec, pmOf, channelOf, normPhone, hash };
  window.__floraSyncBrief = () => ({ status: S.status, step: S.step, took: S.took, errors: S.errors.slice(0, 8), error: S.error || null, result: S.result });
  return 'flora-sync ready';
})();
