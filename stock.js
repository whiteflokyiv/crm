/* ===== Склад, товари, букети ===== */
'use strict';
const MOVE = { receipt: 'Прихід', sale: 'Продаж', return: 'Повернення', writeoff: 'Списання', transfer_in: 'Переміщення +', transfer_out: 'Переміщення −', adjust: 'Інвентаризація', bouquet_build: 'У букет', bouquet_return: 'Розбір букета' };
const WREASONS = ["В'янення", 'Брак від постачальника', 'Пошкодження', 'Зламані стебла', 'Для власних потреб', 'Інше'];
const flTag = r => r.external_ref ? ' <span class="tag g">Flora24</span>' : '';

PAGES.stock = {
  tab: 'left', search: '', cat: '',
  async render(el) {
    const tabs = { left: 'Залишки', receipt: 'Прихід', writeoff: 'Списання', transfer: 'Переміщення', inventory: 'Інвентаризація', history: 'Історія' };
    if (!seeCost()) { delete tabs.receipt; if (this.tab === 'receipt') this.tab = 'left'; }
    el.innerHTML = `<div class="page-head"><h1>Склад</h1>${S.shops.length > 1 ? `<span class="muted">${esc(shopName(S.shop))}</span>` : ''}</div><div class="tabs">${Object.entries(tabs).map(([k, v]) => `<button class="${this.tab === k ? 'on' : ''}" onclick="PAGES.stock.tab='${k}';route()">${v}</button>`).join('')}</div><div id="sb"></div>`;
    await this[this.tab]($('#sb', el));
  },
  async left(box) {
    const rows = await q(sb.from('stock').select('product_id,qty').eq('shop_id', S.shop));
    const st = Object.fromEntries(rows.map(r => [r.product_id, +r.qty]));
    const draw = () => {
      const s = this.search.toLowerCase();
      const list = S.products.filter(p => p.is_active && p.kind !== 'service' && (!this.cat || p.category_id === this.cat) && (!s || p.name.toLowerCase().includes(s)) && (this.cat || s || st[p.id]));
      const val = list.reduce((a, p) => a + (st[p.id] || 0) * p.cost_price, 0);
      const c = seeCost();
      $('#sl').innerHTML = `<div class="small muted" style="margin:6px 0">Позицій: ${list.length}.${c ? ` Собівартість залишку: <b>${money(val)}</b>` : ''}</div><div class="card tw"><table><tr><th style="width:46px"></th><th>Товар</th><th class="num">Залишок</th>${c ? '<th class="num">Собівартість</th>' : ''}<th class="num">Ціна</th>${c ? '<th class="num">Сума (собів.)</th>' : ''}</tr>
        ${list.map(p => { const q = st[p.id] || 0; return `<tr class="click" onclick="PAGES.stock.card('${p.id}')"><td>${p.photo_url ? `<img class="thumb" src="${esc(p.photo_url)}" alt="" loading="lazy">` : noPhoto('thumb')}</td><td style="vertical-align:middle">${esc(p.name)}</td><td class="num">${q < (+p.min_stock || 0) || q < 0 ? `<span class="tag e">${qtyf(q)}</span>` : qtyf(q)} ${esc(p.unit)}</td>${c ? `<td class="num">${money(p.cost_price)}</td>` : ''}<td class="num">${money(p.sale_price)}</td>${c ? `<td class="num">${money(q * p.cost_price)}</td>` : ''}</tr>`; }).join('')}</table></div>`;
    };
    box.innerHTML = `<div class="row"><input class="sp" type="search" placeholder="Пошук товару…" value="${esc(this.search)}" oninput="PAGES.stock.search=this.value;PAGES.stock._d()"><select aria-label="Категорія" onchange="PAGES.stock.cat=this.value;PAGES.stock._d()">${opt(S.cats, this.cat, 'name', 'Усі категорії')}</select>
      <button onclick="PAGES.stock.exportLeft()">${ic('download', 'sm')} CSV</button></div><div id="sl"></div>`;
    this._d = draw; this._st = st; draw();
  },
  exportLeft() {
    const c = seeCost();
    downloadCSV(`zalyshky-${localDate()}.csv`, [['Товар', 'Артикул', 'Залишок', 'Од.', ...(c ? ['Собівартість'] : []), 'Ціна'], ...S.products.filter(p => this._st[p.id]).map(p => [p.name, p.sku, this._st[p.id], p.unit, ...(c ? [p.cost_price] : []), p.sale_price])]);
  },
  async card(pid) {
    const p = prod(pid);
    const mv = await q(sb.from('stock_movements').select('*').eq('product_id', pid).eq('shop_id', S.shop).order('created_at', { ascending: false }).limit(100));
    modal(p.name, `<div class="tw"><table><tr><th>Дата</th><th>Операція</th><th class="num">К-сть</th>${seeCost() ? '<th class="num">Собів.</th>' : ''}<th>Хто</th></tr>${mv.map(m => `<tr><td>${dt(m.created_at)}</td><td>${MOVE[m.type]}${m.note === 'Flora24' ? ' <span class="small muted">звірка з Flora24</span>' : ''}</td><td class="num">${+m.qty > 0 ? '+' : ''}${qtyf(m.qty)}</td>${seeCost() ? `<td class="num">${money(m.unit_cost)}</td>` : ''}<td class="small">${esc(staffName(m.user_id))}</td></tr>`).join('')}</table></div>
      <button style="margin-top:12px" onclick="PAGES.products.edit('${pid}')">${ic('pencil', 'sm')} Картка товару</button>`, { wide: true });
  },
  async receipt(box) {
    if (!seeCost()) { box.innerHTML = '<div class="card empty">Прихід бачать власник і директор.</div>'; return; }
    const list = await q(sb.from('receipts').select('*, suppliers(name)').eq('shop_id', S.shop).order('created_at', { ascending: false }).limit(50));
    box.innerHTML = `<button class="p" onclick="PAGES.stock.newReceipt()">${ic('package-plus', 'sm')} Новий прихід</button>
      <div class="card tw" style="margin-top:10px"><table><tr><th>№</th><th>Дата</th><th>Постачальник</th><th>Валюта</th><th class="num">Сума, ₴</th></tr>
      ${list.map(r => `<tr class="click" onclick="PAGES.stock.showDoc('receipt','${r.id}')"><td>${r.number}</td><td>${dd(r.doc_date)}</td><td>${esc(r.suppliers?.name || '')}${flTag(r)}<div class="small muted">${esc(r.note || '')}</div></td><td>${r.currency}${r.currency !== 'UAH' ? ' @' + r.rate : ''}</td><td class="num">${money(r.total)}</td></tr>`).join('')}</table></div>`;
  },
  newReceipt() {
    const m = modal('Прихід товару', `<div class="form">
      <label class="f">Постачальник<select id="rs">${opt(S.suppliers, '', 'name', '—')}</select></label>
      <label class="f">Дата<input id="rd" type="date" value="${localDate()}"></label>
      <label class="f">№ накладної<input id="rn"></label>
      <label class="f">Валюта<select id="rc"><option>UAH</option><option>USD</option><option>EUR</option></select></label>
      <label class="f">Курс до ₴<input id="rr" type="number" step="0.0001" value="1"></label>
      <label class="f">Дод. витрати, ₴ (доставка, податок)<input id="rx" type="number" value="0"></label></div>
      <p class="small muted">Дод. витрати розподіляються на собівартість пропорційно вартості позицій. Собівартість на складі рахується як середньозважена.</p>
      <div id="rl"></div><div class="row" style="margin-top:8px"><span class="sp muted" id="rt"></span><button class="p" id="rsv">Провести прихід</button></div>`, { wide: true });
    const le = new LineEditor($('#rl', m.el), { cols: ['qty', 'unit_cost', 'sale_price'], onChange: () => {
      const s = le.lines.reduce((a, l) => a + num(l.qty) * num(l.unit_cost), 0);
      $('#rt', m.el).textContent = `Разом: ${r2(s)} ${$('#rc', m.el).value} → ${money(s * num($('#rr', m.el).value) + num($('#rx', m.el).value))}`;
    } });
    $('#rc', m.el).onchange = e => { if (e.target.value === 'UAH') $('#rr', m.el).value = 1; le.onChange(); };
    $('#rr', m.el).oninput = $('#rx', m.el).oninput = () => le.onChange();
    $('#rsv', m.el).onclick = async e => {
      const items = le.items(); if (!items.length) return toast('Додайте товари', 'err');
      e.target.disabled = true;
      try {
        await q(sb.rpc('post_receipt', { p: { shop_id: S.shop, supplier_id: $('#rs', m.el).value || null, doc_date: $('#rd', m.el).value, doc_number: $('#rn', m.el).value, currency: $('#rc', m.el).value, rate: num($('#rr', m.el).value) || 1, extra_costs: num($('#rx', m.el).value), items } }));
        await App.reloadProducts(); m.close(); toast('Прихід проведено'); route();
      } catch { e.target.disabled = false; }
    };
  },
  async writeoff(box) {
    const list = await q(sb.from('writeoffs').select('*').eq('shop_id', S.shop).order('created_at', { ascending: false }).limit(50));
    box.innerHTML = `<button class="p" onclick="PAGES.stock.newWriteoff()">${ic('package-minus', 'sm')} Списання</button>
      <div class="card tw" style="margin-top:10px"><table><tr><th>№</th><th>Дата</th><th>Причина</th><th>Хто</th>${seeCost() ? '<th class="num">Собівартість</th>' : ''}</tr>
      ${list.map(r => `<tr class="click" onclick="PAGES.stock.showDoc('writeoff','${r.id}')"><td>${r.number}</td><td>${dt(r.created_at)}</td><td>${esc(r.reason)}${flTag(r)}<div class="small muted">${esc(r.note || '')}</div></td><td class="small">${esc(staffName(r.created_by))}</td>${seeCost() ? `<td class="num">${money(r.total_cost)}</td>` : ''}</tr>`).join('')}</table></div>`;
  },
  newWriteoff() {
    const m = modal('Списання', `<div class="form"><label class="f">Причина<select id="wr">${WREASONS.map(r => `<option>${r}</option>`).join('')}</select></label><label class="f">Коментар<input id="wn"></label></div>
      <div id="wl" style="margin-top:8px"></div><button class="p" style="margin-top:8px" id="wsv">Списати</button>`, { wide: true });
    const le = new LineEditor($('#wl', m.el), { cols: ['qty'], shop: S.shop });
    $('#wsv', m.el).onclick = async e => {
      const items = le.items(); if (!items.length) return toast('Додайте товари', 'err');
      e.target.disabled = true;
      try { await q(sb.rpc('post_writeoff', { p: { shop_id: S.shop, reason: $('#wr', m.el).value, note: $('#wn', m.el).value, items } })); m.close(); toast('Списано'); route(); } catch { e.target.disabled = false; }
    };
  },
  async transfer(box) {
    const list = await q(sb.from('transfers').select('*').or(`from_shop.eq.${S.shop},to_shop.eq.${S.shop}`).order('created_at', { ascending: false }).limit(50));
    box.innerHTML = `<button class="p" onclick="PAGES.stock.newTransfer()" ${S.shops.length < 2 ? 'disabled' : ''}>${ic('arrow-left-right', 'sm')} Переміщення</button>${S.shops.length < 2 ? ' <span class="small muted">потрібно щонайменше два магазини</span>' : ''}
      <div class="card tw" style="margin-top:10px"><table><tr><th>Дата</th><th>Звідки</th><th>Куди</th><th>Коментар</th></tr>
      ${list.map(r => `<tr class="click" onclick="PAGES.stock.showDoc('transfer','${r.id}')"><td>${dt(r.created_at)}</td><td>${esc(shopName(r.from_shop))}</td><td>${esc(shopName(r.to_shop))}</td><td>${esc(r.note || '')}</td></tr>`).join('')}</table></div>`;
  },
  newTransfer() {
    const m = modal('Переміщення між магазинами', `<div class="form"><label class="f">Звідки<select disabled>${opt(S.shops, S.shop)}</select></label><label class="f">Куди<select id="tt">${opt(S.shops.filter(s => s.id !== S.shop), '')}</select></label><label class="f">Коментар<input id="tn"></label></div>
      <div id="tl" style="margin-top:8px"></div><button class="p" style="margin-top:8px" id="tsv">Перемістити</button>`, { wide: true });
    const le = new LineEditor($('#tl', m.el), { cols: ['qty'], shop: S.shop });
    $('#tsv', m.el).onclick = async e => {
      const items = le.items(); if (!items.length) return toast('Додайте товари', 'err');
      e.target.disabled = true;
      try { await q(sb.rpc('transfer_stock', { p: { from_shop: S.shop, to_shop: $('#tt', m.el).value, note: $('#tn', m.el).value, items } })); m.close(); toast('Переміщено'); route(); } catch { e.target.disabled = false; }
    };
  },
  async inventory(box) {
    const list = await q(sb.from('inventories').select('*').eq('shop_id', S.shop).order('created_at', { ascending: false }).limit(30));
    box.innerHTML = `<div class="row"><button class="p" onclick="PAGES.stock.newInventory(false)">${ic('clipboard-check', 'sm')} Інвентаризація (вибірково)</button><button onclick="PAGES.stock.newInventory(true)">Повна (усі залишки)</button></div>
      <div class="card tw" style="margin-top:10px"><table><tr><th>Дата</th><th>Хто</th><th>Коментар</th>${seeCost() ? '<th class="num">Різниця (собів.)</th>' : ''}</tr>
      ${list.map(r => `<tr class="click" onclick="PAGES.stock.showDoc('inventory','${r.id}')"><td>${dt(r.created_at)}</td><td class="small">${esc(staffName(r.created_by))}</td><td>${esc(r.note || '')}</td>${seeCost() ? `<td class="num">${money(r.diff_cost)}</td>` : ''}</tr>`).join('')}</table></div>`;
  },
  async newInventory(full) {
    const m = modal('Інвентаризація', `<p class="small muted">Вкажіть фактичну кількість. Різниця з обліковою буде скоригована.</p><label class="f">Коментар<input id="in"></label><div id="il" style="margin-top:8px"></div><button class="p" style="margin-top:8px" id="isv">Застосувати</button>`, { wide: true });
    const le = new LineEditor($('#il', m.el), { cols: ['actual_qty'], shop: S.shop });
    if (full) {
      await le.loadStock();
      S.products.filter(p => le.stock[p.id]).forEach(p => le.lines.push({ product_id: p.id, name: p.name, actual_qty: le.stock[p.id] }));
      le.render();
    }
    $('#isv', m.el).onclick = async e => {
      const items = le.items(); if (!items.length) return toast('Додайте товари', 'err');
      e.target.disabled = true;
      try { await q(sb.rpc('apply_inventory', { p: { shop_id: S.shop, note: $('#in', m.el).value, items } })); m.close(); toast('Залишки скориговано'); route(); } catch { e.target.disabled = false; }
    };
  },
  async history(box) {
    const mv = await q(sb.from('stock_movements').select('*').eq('shop_id', S.shop).order('created_at', { ascending: false }).limit(300));
    box.innerHTML = `<div class="card tw"><table><tr><th>Дата</th><th>Товар</th><th>Операція</th><th class="num">К-сть</th><th>Хто</th></tr>${mv.map(m => `<tr><td class="small">${dt(m.created_at)}</td><td>${esc(prod(m.product_id)?.name || '')}</td><td>${MOVE[m.type]}${m.note === 'Flora24' ? ' <span class="small muted">звірка з Flora24</span>' : ''}</td><td class="num">${+m.qty > 0 ? '+' : ''}${qtyf(m.qty)}</td><td class="small">${esc(staffName(m.user_id))}</td></tr>`).join('')}</table></div>`;
  },
  async showDoc(kind, id) {
    const T = { receipt: ['receipt_items', 'receipt_id', ['qty', 'unit_cost', 'unit_cost_uah']], writeoff: ['writeoff_items', 'writeoff_id', ['qty', 'unit_cost']], transfer: ['transfer_items', 'transfer_id', ['qty']], inventory: ['inventory_items', 'inventory_id', ['expected_qty', 'actual_qty', 'unit_cost']] }[kind];
    if (kind === 'receipt' && !seeCost()) return;
    if (!seeCost()) T[2] = T[2].filter(c => !c.startsWith('unit_cost'));
    const H = { qty: 'К-сть', unit_cost: kind === 'receipt' ? 'Ціна (валюта)' : 'Собів.', unit_cost_uah: 'Собів., ₴', expected_qty: 'Облік', actual_qty: 'Факт' };
    const rows = await q(sb.from(T[0]).select('*').eq(T[1], id));
    modal({ receipt: 'Прихід', writeoff: 'Списання', transfer: 'Переміщення', inventory: 'Інвентаризація' }[kind], rows.length ? `<div class="tw"><table><tr><th>Товар</th>${T[2].map(c => `<th class="num">${H[c]}</th>`).join('')}</tr>${rows.map(r => `<tr><td>${esc(prod(r.product_id)?.name || '')}</td>${T[2].map(c => `<td class="num">${qtyf(r[c])}</td>`).join('')}</tr>`).join('')}</table></div>` : '<div class="empty">У цьому документі немає позицій, які є серед товарів CRM.</div>', { wide: true });
  },
};

/* ===== Товари ===== */
// Групи товарів: швидкопсувне (квіти й фрукти) окремо від того, що не псується
const PGROUPS = [['fresh', 'Квіти та фрукти', 'швидкопсувне'], ['pack', 'Пакування', 'аквабокси, коробки, папір, стрічки'], ['other', 'Інше, що не псується', 'декор, листівки, подарунки, вазони'], ['service', 'Послуги', '']];
function pgroup(p) {
  if (p.kind === 'service') return 'service';
  const cat = (S.cats.find(c => c.id === p.category_id)?.name || '').toLowerCase();
  if (p.kind === 'flower' || /фрукт|ягод/.test(cat)) return 'fresh';
  return p.kind === 'packaging' ? 'pack' : 'other';
}
PAGES.products = {
  search: '', cat: '', all: false, st: {}, grp: '',
  async render(el) {
    await App.reloadProducts();
    const rows = await q(sb.from('stock').select('product_id,qty').eq('shop_id', S.shop));
    this.st = Object.fromEntries(rows.map(r => [r.product_id, +r.qty]));
    el.innerHTML = `<div class="page-head"><h1>Товари та послуги</h1><button class="p" onclick="PAGES.products.edit()">${ic('plus', 'sm')} Товар</button></div>
      <div class="row"><input class="sp" type="search" placeholder="Пошук: назва або артикул…" value="${esc(this.search)}" oninput="PAGES.products.search=this.value;PAGES.products.draw()"><select aria-label="Категорія" onchange="PAGES.products.cat=this.value;PAGES.products.draw()">${opt(S.cats, this.cat, 'name', 'Усі категорії')}</select></div>
      <div id="plg" class="chips wrap" style="margin-top:10px"></div>
      <div id="plf" class="row" style="margin-top:10px;min-height:32px"></div><div id="pl" style="margin-top:8px"></div>`;
    this.draw();
  },
  draw() {
    if (!$('#pl') || !$('#plg') || !$('#plf')) return;          // сторінку вже закрито, поки чекали дані
    const s = this.search.toLowerCase(), st = this.st;
    const base = S.products.filter(p => (!this.cat || p.category_id === this.cat) && (!s || p.name.toLowerCase().includes(s) || (p.sku || '').toLowerCase().includes(s)));
    const found = this.grp ? base.filter(p => pgroup(p) === this.grp) : base;
    const has = p => p.kind === 'service' || (st[p.id] || 0) > 0;          // послуги залишку не мають — їх показуємо завжди
    const inStock = found.filter(has), hidden = found.length - inStock.length;
    const list = this.all || s ? found : inStock;                          // пошук знаходить усе, навіть те, чого зараз немає
    const vis = p => this.all || s || has(p);
    $('#plg').innerHTML = `<button class="${this.grp ? '' : 'on'}" onclick="PAGES.products.grp='';PAGES.products.draw()">Усе <span class="cnt">${base.filter(vis).length}</span></button>` +
      PGROUPS.map(([k, name]) => { const n = base.filter(p => pgroup(p) === k && vis(p)).length; return n || this.grp === k ? `<button class="${this.grp === k ? 'on' : ''}" onclick="PAGES.products.grp='${k}';PAGES.products.draw()">${name} <span class="cnt">${n}</span></button>` : ''; }).join('');
    $('#plf').innerHTML = s ? `<span class="small muted">Знайдено: ${found.length}. Пошук показує й те, чого немає на залишку.</span>`
      : this.all ? `<button class="s" onclick="PAGES.products.all=false;PAGES.products.draw()">${ic('filter', 'sm')} Показувати лише те, що є на залишку</button><span class="small muted">Показано всі: ${found.length}</span>`
      : `<span class="tag stk">На залишку${S.shops.length > 1 ? ' у «' + esc(shopName(S.shop)) + '»' : ''}: ${inStock.length}</span>${hidden ? `<button class="s" onclick="PAGES.products.all=true;PAGES.products.draw()">${ic('eye', 'sm')} Показати всі: ще ${hidden} без залишку</button>` : ''}`;
    const left = p => { if (p.kind === 'service') return '<span class="small muted">послуга</span>';
      const q = st[p.id] || 0, u = esc(p.unit || '');
      return q > 0 ? `<span class="tag stk ${q < (+p.min_stock || 0) ? 'w' : ''}" ${q < (+p.min_stock || 0) ? 'title="Менше за мінімальний залишок"' : ''}>${qtyf(q)} ${u}</span>` : q < 0 ? `<span class="tag e">${qtyf(q)} ${u}</span>` : '<span class="tag g">немає</span>'; };
    const sc = seeCost();
    const row = p => `<tr class="click" onclick="PAGES.products.edit('${p.id}')" style="${p.is_active ? '' : 'opacity:.5'}"><td>${p.photo_url ? `<img class="thumb" src="${esc(p.photo_url)}" alt="" loading="lazy">` : noPhoto('thumb')}</td><td>${esc(p.name)}<div class="small muted">${esc(p.sku || '')} ${KIND[p.kind]}</div></td><td>${left(p)}</td><td>${esc(S.cats.find(c => c.id === p.category_id)?.name || '')}</td>${sc ? `<td class="num">${money(p.cost_price)}</td>` : ''}<td class="num">${money(p.sale_price)}</td>${sc ? `<td class="num">${+p.cost_price ? Math.round((p.sale_price / p.cost_price - 1) * 100) + '%' : '—'}</td>` : ''}<td>${p.show_in_store ? ic('check', 'sm') : ''}</td></tr>`;
    const head = `<tr><th></th><th>Назва</th><th>Залишок</th><th>Категорія</th>${sc ? '<th class="num">Собівартість</th>' : ''}<th class="num">Ціна</th>${sc ? '<th class="num">Націнка</th>' : ''}<th>Вітрина</th></tr>`;
    $('#pl').innerHTML = list.length
      ? PGROUPS.map(([k, name, hint]) => { const part = list.filter(p => pgroup(p) === k); if (!part.length) return '';
          return `<h3 class="pgh">${name} <span class="muted">${part.length}</span>${hint ? `<small class="muted">${hint}</small>` : ''}</h3><div class="card tw"><table>${head}${part.map(row).join('')}</table></div>`; }).join('')
      : `<div class="card empty">${s ? 'Нічого не знайдено.' : hidden ? 'На залишку зараз нічого немає — натисніть «Показати всі» вище.' : 'Товарів ще немає.'}</div>`;
  },
  edit(id, after) {
    const p = id ? prod(id) : { kind: 'flower', unit: 'шт', is_active: true, cost_price: 0, sale_price: 0, min_stock: 0 };
    const m = modal(id ? p.name : 'Новий товар', `<form class="form" id="pf">
      <label class="f">Назва<input name="name" value="${esc(p.name || '')}" required></label>
      <label class="f">Артикул<input name="sku" value="${esc(p.sku || '')}"></label>
      <label class="f">Категорія<select name="category_id">${opt(S.cats, p.category_id, 'name', '—')}</select></label>
      <label class="f">Тип<select name="kind">${optKV(KIND, p.kind)}</select></label>
      <label class="f">Одиниця<input name="unit" value="${esc(p.unit)}"></label>
      ${seeCost() ? `<label class="f">Собівартість, ₴<input name="cost_price" type="number" step="0.01" value="${p.cost_price}"></label>` : ''}
      <label class="f">Ціна продажу, ₴<input name="sale_price" type="number" step="0.01" value="${p.sale_price}"></label>
      <label class="f">Мін. залишок<input name="min_stock" type="number" step="any" value="${p.min_stock}"></label>
      <label class="f">Штрихкод<input name="barcode" value="${esc(p.barcode || '')}"></label>
      <label class="f"><span><input type="checkbox" name="is_active" ${p.is_active ? 'checked' : ''}> Активний</span></label>
      <label class="f"><span><input type="checkbox" name="show_in_store" ${p.show_in_store ? 'checked' : ''}> На онлайн-вітрині</span></label>
      </form><label class="f" style="margin-top:8px">Опис (для вітрини)<textarea name="description" form="pf" id="pd">${esc(p.description || '')}</textarea></label>
      <div class="row" style="margin-top:8px">${p.photo_url ? `<img src="${esc(p.photo_url)}" style="width:80px;border-radius:8px">` : ''}<label class="btn">${ic('camera', 'sm')} Фото<input type="file" accept="image/*" hidden id="pph"></label></div>
      <div class="row" style="margin-top:12px"><button class="p" id="psv">Зберегти</button></div>`);
    let photo = p.photo_url;
    $('#pph', m.el).onchange = async e => { if (e.target.files[0]) { photo = await uploadPhoto(e.target.files[0], 'products'); toast('Фото завантажено'); } };
    $('#psv', m.el).onclick = async () => {
      const f = formData($('#pf', m.el)); f.description = $('#pd', m.el).value;
      if (!f.name) return toast('Вкажіть назву', 'err');
      ['cost_price', 'sale_price', 'min_stock'].forEach(k => f[k] = num(f[k]));
      if (!seeCost()) delete f.cost_price;            // флорист собівартість не бачить і не змінює
      f.category_id = f.category_id || null; f.photo_url = photo || null;
      const row = id ? await q(sb.from('products').update(f).eq('id', id).select().single()) : await q(sb.from('products').insert(f).select().single());
      await App.reloadProducts(); m.close(); toast('Збережено');
      if (after) after(row); else if (location.hash.startsWith('#/products')) this.draw();
    };
  },
};

/* ===== Букети (вітрина магазину) ===== */
PAGES.bouquets = {
  st: 'showcase',
  async render(el) {
    const rows = await q(sb.from('bouquets').select('*, bouquet_items(*)').eq('shop_id', S.shop).in('status', this.st === 'showcase' ? ['showcase', 'reserved'] : ['sold', 'writeoff', 'disassembled']).order('created_at', { ascending: false }).limit(100));
    const age = b => Math.floor((Date.now() - new Date(b.created_at)) / 86400000);
    el.innerHTML = `<div class="page-head"><h1>Букети</h1><button class="p" onclick="PAGES.bouquets.build()">${ic('flower-2', 'sm')} Зібрати букет</button></div>
      <div class="chips" style="margin-bottom:10px"><button class="${this.st === 'showcase' ? 'on' : ''}" onclick="PAGES.bouquets.st='showcase';route()">На вітрині</button><button class="${this.st !== 'showcase' ? 'on' : ''}" onclick="PAGES.bouquets.st='closed';route()">Архів</button></div>
      <div class="tiles" style="grid-template-columns:repeat(auto-fill,minmax(210px,1fr))">${rows.map(b => `<div class="card" style="padding:12px">
        ${b.photo_url ? `<img src="${esc(b.photo_url)}" alt="" loading="lazy" style="width:100%;height:190px;object-fit:cover;border-radius:10px;margin-bottom:8px">` : ''}
        <div class="row"><b class="sp">${esc(b.name)}</b>${b.external_ref ? '<span class="tag g">Flora24</span>' : ''}${b.show_in_store ? '<span class="tag">сайт</span>' : ''}</div>
        <div class="row"><span class="total" style="font-size:18px">${money(b.price)}</span><span class="sp"></span>${seeCost() ? `<span class="small muted">собів. ${money(b.cost)}</span>` : ''}</div>
        <div class="small muted">${b.bouquet_items.map(i => `${esc(prod(i.product_id)?.name || '')} ×${qtyf(i.qty)}`).join(', ')}</div>
        <div class="small">${b.status === 'reserved' ? '<span class="tag w">резерв</span>' : ''} ${b.status === 'showcase' || b.status === 'reserved' ? `<span class="${age(b) >= 3 ? 'tag e' : 'muted'}">${age(b)} дн. на вітрині</span>` : `<span class="tag g">${{ sold: 'продано', writeoff: 'списано', disassembled: 'розібрано' }[b.status]}</span>`}</div>
        ${['showcase', 'reserved'].includes(b.status) && !b.external_ref ? `<div class="row" style="margin-top:8px"><button class="s i" aria-label="Редагувати" onclick="PAGES.bouquets.edit('${b.id}')">${ic('pencil', 'sm')}</button><button class="s" onclick="PAGES.bouquets.close('${b.id}',true)">Розібрати</button><button class="s d" onclick="PAGES.bouquets.close('${b.id}',false)">Списати</button></div>` : ''}
      </div>`).join('') || `<div class="empty">${ic('flower-2')}Букетів немає</div>`}</div>`;
  },
  build() {
    const m = modal('Зібрати букет', `<div class="form"><label class="f">Назва<input id="bn" value="Букет"></label><label class="f">Ціна продажу, ₴<input id="bp" type="number"></label>
      <label class="f"><span><input type="checkbox" id="bs"> Показати на сайті</span></label></div>
      <div class="row" style="margin-top:8px"><label class="btn">${ic('camera', 'sm')} Фото<input type="file" accept="image/*" capture="environment" hidden id="bph"></label><span class="small muted" id="bphs"></span></div>
      <div id="bl" style="margin-top:8px"></div><div class="row" style="margin-top:8px"><span class="sp muted" id="bt"></span><button class="p" id="bsv">Зібрати (списати зі складу)</button></div>`, { wide: true });
    let photo = null;
    const le = new LineEditor($('#bl', m.el), { cols: ['qty'], shop: S.shop, onChange: () => {
      const c = le.lines.reduce((a, l) => a + num(l.qty) * (prod(l.product_id)?.cost_price || 0), 0);
      const s = le.lines.reduce((a, l) => a + num(l.qty) * (prod(l.product_id)?.sale_price || 0), 0);
      $('#bt', m.el).innerHTML = `${seeCost() ? `Собівартість ${money(c)}, з` : 'З'}а прайсом ${money(s)} <button class="s" id="bpp">Поставити цю ціну</button>`;
      $('#bpp', m.el).onclick = () => $('#bp', m.el).value = r2(s);
    } });
    $('#bph', m.el).onchange = async e => { if (e.target.files[0]) { $('#bphs', m.el).textContent = 'завантаження…'; photo = await uploadPhoto(e.target.files[0], 'bouquets'); $('#bphs', m.el).textContent = 'фото додано'; } };
    $('#bsv', m.el).onclick = async e => {
      const items = le.items(); if (!items.length) return toast('Додайте квіти', 'err');
      e.target.disabled = true;
      try { await q(sb.rpc('build_bouquet', { p: { shop_id: S.shop, name: $('#bn', m.el).value, price: num($('#bp', m.el).value), show_in_store: $('#bs', m.el).checked, photo_url: photo, items } })); m.close(); toast('Букет на вітрині'); route(); } catch { e.target.disabled = false; }
    };
  },
  async edit(id) {
    const b = await q(sb.from('bouquets').select('*').eq('id', id).single());
    const m = modal(`Букет №${b.number}`, `<div class="form"><label class="f">Назва<input id="en" value="${esc(b.name)}"></label><label class="f">Ціна<input id="ep" type="number" value="${b.price}"></label>
      <label class="f"><span><input type="checkbox" id="es" ${b.show_in_store ? 'checked' : ''}> На сайті</span></label></div><label class="f" style="margin-top:8px">Опис<textarea id="ed">${esc(b.description || '')}</textarea></label>
      <div class="row" style="margin-top:8px"><label class="btn">${ic('camera', 'sm')} Фото<input type="file" accept="image/*" hidden id="eph"></label><span class="sp"></span><button class="p" id="esv">Зберегти</button></div>`);
    let photo = b.photo_url;
    $('#eph', m.el).onchange = async e => { if (e.target.files[0]) { photo = await uploadPhoto(e.target.files[0], 'bouquets'); toast('Фото завантажено'); } };
    $('#esv', m.el).onclick = async () => { await q(sb.from('bouquets').update({ name: $('#en', m.el).value, price: num($('#ep', m.el).value), show_in_store: $('#es', m.el).checked, description: $('#ed', m.el).value, photo_url: photo }).eq('id', id)); m.close(); route(); };
  },
  async close(id, ret) {
    if (!(await confirmBox(ret ? 'Розібрати букет і повернути квіти на склад?' : 'Списати букет повністю?', { ok: ret ? 'Розібрати' : 'Списати', danger: !ret }))) return;
    await q(sb.rpc('close_bouquet', { p_id: id, p_return: ret, p_reason: 'Букет списано' })); toast('Готово'); route();
  },
};
