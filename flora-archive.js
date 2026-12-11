/* White Flo CRM · повний архів Flora24
   Запускається у вкладці my.flora24.online, де користувач уже увійшов. Нічого в Flora24 не змінює:
   лише відкриває сторінки й читає те, що на них видно, і складає в CRM (таблиця flora_archive).
     window.__floraArchiveStart('<ключ синхронізації>', { parts: ['orders','lists','pages','details'] })
   Стан: window.__floraArchive = { status, step, log, errors, counts } */
(() => {
  'use strict';
  const API = 'https://pbmnwhuxtjwnbchemtml.supabase.co/rest/v1/rpc/';
  const ANON = 'sb_publishable_WeUH7vq8Q_jXNXbOWyVbbA_MsH5Eydp';
  const S = window.__floraArchive = window.__floraArchive && window.__floraArchive.status === 'running'
    ? window.__floraArchive : { status: 'idle', step: '', log: [], errors: [], counts: {} };
  const SS = S;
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

  RANGE = 'Current Year';
  const tabPanel = async name => {
    const b = [...document.querySelectorAll('[role=tab]')].find(x => clean(x.innerText) === name); if (!b) return null;
    b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.click(); b.focus();
    for (let i = 0; i < 12; i++) { await sleep(120); if (b.getAttribute('aria-selected') === 'true') break; }
    await sleep(350);
    const p = [...document.querySelectorAll('[role=tabpanel]')].filter(x => x.offsetParent !== null || x.getAttribute('data-state') === 'active');
    return p.map(x => x.innerText).join('\n');
  };

  // відкрити будь-яку сторінку й дочекатися, поки текст перестане змінюватись
  const goPage = async (path, ms = 15000) => {
    history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    const t0 = Date.now(); let last = '', same = 0;
    while (Date.now() - t0 < ms) {
      await sleep(250); if (loggedOut()) throw new Error('LOGIN');
      if (location.pathname !== path) continue;
      const t = mainEl().innerText; if (t.length > 80 && t === last) { if (++same >= 4) return true; } else { same = 0; last = t; }
    }
    return location.pathname === path;
  };
  const imgs = () => [...new Set([...mainEl().querySelectorAll('img')].filter(outPop).map(i => i.currentSrc || i.src).filter(s => /^https:\/\//.test(s) && !/logo|avatar|placeholder/i.test(s) && !s.startsWith(location.origin + '/')))];
  const text = () => mainEl().innerText.replace(/\n{3,}/g, '\n\n').slice(0, 60000);

  // усі сторінки списку → { heads, rows: [{cells, href}] , total }
  const readList = async (path, opts = {}) => {
    resetPager();
    if (!(await goPage(path))) throw new Error('сторінка ' + path + ' не відкрилась');
    await settle();
    if (opts.range !== false && rangeBtn()) { await firstPage(); await setRange(RANGE); }
    await setPageSize(100); await firstPage(); await settle();
    const out = []; let heads = [];
    for (let page = 0; page < 80; page++) {
      heads = [...document.querySelectorAll('table thead th')].filter(outPop).map(th => clean(th.innerText));
      for (const tr of trs()) {
        const cells = [...tr.querySelectorAll('td')].map(td => clean(td.innerText));
        if (cells.length < 2 || /^No results/i.test(cells.join(' '))) continue;
        const a = tr.querySelector('a[href^="/"]'); out.push({ cells, href: a ? a.getAttribute('href') : null });
      }
      const [, next] = navBtns(); if (!next || next.disabled) break;
      const s = sig(); next.click(); if (!(await waitChange(s))) { fail('pager ' + path, 'сторінка ' + (page + 2)); break; }
    }
    const f = footInfo() || {};
    return { path, heads, rows: out, total: f.total == null ? null : f.total, range: clean((rangeBtn() || {}).innerText || ''), text: out.length ? '' : text() };
  };
  // картка: текст, усі вкладки, фото
  // відкрити картку; Flora24 іноді перенаправляє на іншу адресу (зміна → каса), тому чекаємо будь-якої нової сторінки
  const goCard = async (path, readyRe, ms = 15000) => {
    const from = location.pathname + location.search;
    history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    const t0 = Date.now(); let last = '', same = 0;
    while (Date.now() - t0 < ms) {
      await sleep(200); if (loggedOut()) throw new Error('LOGIN');
      const here = location.pathname + location.search; if (here === from && path !== from) continue;
      const t = mainEl().innerText; if (readyRe && !readyRe.test(t)) continue;
      if (t.length > 80 && t === last) { if (++same >= 3) return true; } else { same = 0; last = t; }
    }
    return false;
  };
  const readCard = async (path, readyRe) => {
    if (!(await goCard(path, readyRe))) return null;
    await sleep(500);
    const d = { path, url: location.pathname + location.search, text: text(), images: imgs(), tabs: {} };
    const tabEls = () => [...document.querySelectorAll('[role=tab]')].filter(outPop);
    const panel = () => [...document.querySelectorAll('[role=tabpanel]')].filter(x => x.getAttribute('data-state') === 'active' || x.offsetParent !== null).map(x => x.innerText).join('\n');
    const act = tabEls().find(x => x.getAttribute('aria-selected') === 'true');
    if (act) d.tabs[clean(act.innerText)] = panel().slice(0, 20000);           // відкрита вкладка — без зайвого кліку
    for (const b of tabEls()) {
      const name = clean(b.innerText); if (!name || name in d.tabs) continue;
      b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.click();
      let last = null, same = 0;
      for (let i = 0; i < 20; i++) { await sleep(120); if (b.getAttribute('aria-selected') !== 'true') continue; const t = panel(); if (t === last) { if (++same >= 2) break; } else { same = 0; last = t; } }
      d.tabs[name] = (last || panel()).slice(0, 20000); d.images.push(...imgs().filter(x => !d.images.includes(x)));
    }
    return d;
  };

  const rpc = async (fn, body) => {
    const r = await fetch(API + fn, { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + ANON, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const t = await r.text(); if (!r.ok) throw new Error('CRM ' + fn + ': ' + r.status + ' ' + t.slice(0, 300));
    return t ? JSON.parse(t) : null;
  };
  let KEY = null, BUF = [];
  const put = async (kind, k, data, force) => {
    BUF.push({ kind, key: String(k), data }); S.counts[kind] = (S.counts[kind] || 0) + 1;
    if (force || BUF.length >= 40 || JSON.stringify(BUF).length > 1500000) await flush();
  };
  const flush = async () => { if (!BUF.length) return; const b = BUF; BUF = []; for (let i = 0; i < 3; i++) { try { const r = await rpc('flora_archive_put', { p_key: KEY, p_items: b }); S.saved = r.total; return; } catch (e) { if (i === 2) { fail('save', e); BUF.unshift(...b); throw e; } await sleep(2000); } } };

  // списки, які архівуються повністю (за поточний рік, якщо є вибір періоду)
  const LISTS = ['/orders', '/finances/expenses', '/finances/finaccounts', '/finances/transactions', '/orders/deliveries',
    '/marketing/customers', '/marketing/discounts', '/marketing/bonus-groups', '/marketing/loyalty-programs', '/marketing/labels',
    '/products', '/compositions', '/suppliers', '/supplies', '/wastes', '/inventories', '/inventory-checks', '/inventory-transfers',
    '/product-price-reductions', '/manufacture', '/shifts', '/settings/places', '/settings/users', '/settings/taxes', '/site/tags'];
  // у цих списках відкриваємо ще й кожну картку
  const DETAIL = ['/marketing/customers', '/marketing/discounts', '/marketing/bonus-groups', '/marketing/loyalty-programs', '/compositions',
    '/suppliers', '/inventory-checks', '/inventory-transfers', '/shifts', '/finances/finaccounts', '/product-price-reductions', '/manufacture'];
  // сторінки без таблиць або зі звітами: зберігаємо текст (без налаштувань оплати й інтеграцій, де можуть бути ключі)
  const PAGES = ['/finances/cash-registers', '/finances/payroll', '/marketing/events', '/categories', '/compositions', '/recipes', '/site/categories', '/site/settings/general',
    '/work-schedule', '/tasks', '/statistics/general', '/statistics/top-products', '/statistics/top-customers', '/statistics/top-waste',
    '/statistics/participants', '/statistics/pnl', '/statistics/abc', '/settings/company', '/orders/assembly-plan'];

  async function run(opts) {
    if (opts.resume) {        // продовжити: пропустити картки й замовлення, які вже лежать в архіві
      const [o, c] = await Promise.all([rpc('flora_archive_paths', { p_key: KEY, p_kind: 'order' }), rpc('flora_archive_paths', { p_key: KEY, p_kind: 'card' })]);
      opts.skipOrders = [...(opts.skipOrders || []), ...(o || [])]; opts.skipCards = [...(opts.skipCards || []), ...(c || [])];
      log('Уже в архіві: замовлень ' + (o || []).length + ', карток ' + (c || []).length);
    }
    const parts = opts.parts || ['lists', 'details', 'pages', 'orders'];
    const lists = {};
    if (parts.includes('lists') || parts.includes('details') || parts.includes('orders')) for (const p of LISTS) {
      if (p === '/orders' && !parts.includes('orders') && !parts.includes('lists')) continue;
      try { log('Список ' + p); const L = await readList(p); lists[p] = L; if (parts.includes('lists')) await put('list', p, L); log('Список ' + p + ': ' + L.rows.length + (L.total != null ? ' із ' + L.total : '')); }
      catch (e) { if (e.message === 'LOGIN') throw e; fail('list ' + p, e); }
    }
    if (parts.includes('pages')) for (const p of PAGES) {
      try { log('Сторінка ' + p); if (!(await goPage(p))) { fail('page ' + p, 'не відкрилась'); continue; }
        if (rangeBtn()) { await setRange(RANGE); await sleep(1500); }
        let ledger = null;
        if (p === '/stock-ledger') {   // історія руху: або сторінки з кнопкою «далі», або стрічка, що довантажується
          const rowsNow = () => trs().map(tr => [...tr.querySelectorAll('td')].map(td => clean(td.innerText)));
          ledger = [];
          for (let i = 0; i < 600; i++) {
            const [, nx] = navBtns();
            if (nx) { ledger.push(...rowsNow()); if (nx.disabled) break; const s = sig(); nx.click(); if (!(await waitChange(s))) break; continue; }
            const more = [...mainEl().querySelectorAll('button')].filter(outPop).find(b => /load more|show more|більше/i.test(b.innerText) && !b.disabled);
            const n0 = trs().length;
            if (more) more.click(); else { const last = trs().pop(); if (last) last.scrollIntoView(); window.scrollTo(0, document.body.scrollHeight); (mainEl().scrollTo || (() => {})).call(mainEl(), 0, 1e9); }
            let grown = false; for (let k = 0; k < 30; k++) { await sleep(200); if (trs().length > n0) { grown = true; break; } }
            if (!grown) { ledger = rowsNow(); break; }
          }
        }
        await put('page', p, { path: p, text: text(), images: imgs(), range: clean((rangeBtn() || {}).innerText || ''), heads: [...document.querySelectorAll('table thead th')].filter(outPop).map(th => clean(th.innerText)), rows: ledger || trs().map(tr => [...tr.querySelectorAll('td')].map(td => clean(td.innerText))) });
      } catch (e) { if (e.message === 'LOGIN') throw e; fail('page ' + p, e); }
    }
    if (parts.includes('details')) for (const p of DETAIL) {
      const L = lists[p]; if (!L) continue; let n = 0;
      const skipC = new Set(opts.skipCards || []);
      for (const r of L.rows) { if (!r.href || skipC.has(r.href)) continue;
        try { S.step = 'Картка ' + p + ' ' + (++n) + '/' + L.rows.length; const d = await readCard(r.href); if (d) await put('card', r.href, { list: p, cells: r.cells, ...d }); }
        catch (e) { if (e.message === 'LOGIN') throw e; fail('card ' + r.href, e); } }
    }
    if (parts.includes('orders')) {
      const L = lists['/orders']; if (!L) throw new Error('немає списку замовлень');
      const iN = L.heads.indexOf('#'); const skip = new Set(opts.skipOrders || []); let n = 0;
      const rows = L.rows.filter(r => r.href && !skip.has(r.href));
      for (const r of rows) {
        try { S.step = 'Замовлення ' + (iN >= 0 ? r.cells[iN] : '') + ' (' + (++n) + '/' + rows.length + ')'; const d = await readCard(r.href, /Order Items/);
          if (d) await put('order', iN >= 0 ? r.cells[iN] : r.href, { cells: r.cells, heads: L.heads, ...d }); else fail('order ' + r.href, 'картка не відкрилась'); }
        catch (e) { if (e.message === 'LOGIN') throw e; fail('order ' + r.href, e); }
      }
    }
    await flush();
  }
  window.__floraArchiveStart = (k, opts = {}) => {
    if (S.status === 'running') return 'already running';
    KEY = k; S.status = 'running'; S.errors = []; S.counts = {}; S.log = []; S.t0 = Date.now();
    run(opts).then(() => { S.status = 'done'; log('Готово: ' + JSON.stringify(S.counts)); })
      .catch(e => { if (e && e.message === 'LOGIN') { S.status = 'login'; log('Flora24 просить увійти'); } else { S.status = 'error'; S.error = String(e && e.message || e); log('Помилка: ' + S.error); } });
    return 'started';
  };
  window.__floraArchiveBrief = () => ({ status: S.status, step: S.step, counts: S.counts, saved: S.saved, errors: S.errors.slice(-8), min: Math.round((Date.now() - (S.t0 || Date.now())) / 60000) });
  return 'flora-archive ready';
})();
