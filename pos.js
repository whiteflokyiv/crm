/* ===== Каса ===== */
'use strict';
const POS = { cart: [], client: null, order: null, discount: 0, promo: '', bonus: 0, method: 'cash', entity: '', cat: '', search: '', stock: {}, bouquets: [], all: false };
PAGES.pos = {
  async render(el, orderId) {
    if (orderId && POS.order?.id !== orderId) await this.loadOrder(orderId);
    if (!POS.entity || !S.entities.find(e => e.id === POS.entity)) POS.entity = (S.entities.find(e => e.shop_id === S.shop && e.is_default) || S.entities.find(e => e.shop_id === S.shop) || S.entities[0])?.id || '';
    const [st, bq] = await Promise.all([
      q(sb.from('stock').select('product_id,qty').eq('shop_id', S.shop)),
      q(sb.from('bouquets').select('*').eq('shop_id', S.shop).in('status', ['showcase', 'reserved']).order('created_at', { ascending: false })),
    ]);
    POS.stock = Object.fromEntries(st.map(r => [r.product_id, +r.qty])); POS.bouquets = bq;
    el.innerHTML = `<div class="pos"><div>
        <div class="row"><input id="ps" class="sp" placeholder="Пошук товару або букета…" value="${esc(POS.search)}"><button onclick="PAGES.pos.free()">${ic('plus', 'sm')} Довільна позиція</button></div>
        <div class="chips" style="margin-top:8px"><button class="${POS.cat === '' ? 'on' : ''}" data-c="">Усе</button><button class="${POS.cat === 'bq' ? 'on' : ''}" data-c="bq">${ic('flower-2', 'sm')} Вітрина (${bq.filter(b => b.status === 'showcase').length})</button>
          ${S.cats.map(c => `<button class="${POS.cat === c.id ? 'on' : ''}" data-c="${c.id}">${esc(c.name)}</button>`).join('')}</div>
        <div class="tiles" id="pt"></div><div id="ptmore"></div></div>
      <div class="card cart" id="cart"></div></div><div id="cartbar"></div>`;
    $('#ps', el).oninput = e => { POS.search = e.target.value; this.tiles(); };
    $$('.chips button', el).forEach(b => b.onclick = () => { POS.cat = b.dataset.c; $$('.chips button', el).forEach(x => x.classList.toggle('on', x === b)); this.tiles(); });
    this.tiles(); this.cartRender();
  },
  tiles() {
    const s = POS.search.toLowerCase();
    let html = '', hidden = 0;
    if (POS.cat === '' || POS.cat === 'bq') {
      html += POS.bouquets.filter(b => b.status === 'showcase' && (!s || b.name.toLowerCase().includes(s)) && !POS.cart.find(c => c.bouquet_id === b.id))
        .map(b => `<div class="tile bq" onclick="PAGES.pos.addBouquet('${b.id}')">${b.photo_url ? `<img src="${esc(b.photo_url)}" loading="lazy" alt="">` : ''}<div class="n">${esc(b.name)}</div><div class="pr">${money(b.price)}</div><div class="st">на вітрині з ${dd(b.created_at.slice(0, 10))}</div></div>`).join('');
    }
    if (POS.cat !== 'bq') {
      // за замовчуванням видно лише те, що є на залишку (і послуги); пошук знаходить усе
      const found = S.products.filter(p => p.is_active && (!POS.cat || p.category_id === POS.cat) && (!s || p.name.toLowerCase().includes(s) || (p.sku || '').toLowerCase().includes(s) || (p.barcode || '') === s));
      const inStock = found.filter(p => p.kind === 'service' || (POS.stock[p.id] ?? 0) > 0);
      hidden = POS.all || s ? 0 : found.length - inStock.length;
      html += (POS.all || s ? found : inStock)
        .slice(0, 300).map(p => {
          const q = POS.stock[p.id] ?? 0, svc = p.kind === 'service';
          return `<div class="tile ${!svc && q <= 0 ? 'low' : ''}" onclick="PAGES.pos.addProduct('${p.id}')">${p.photo_url ? `<img src="${esc(p.photo_url)}" loading="lazy" alt="">` : svc ? '' : noPhoto('big')}<div class="n">${esc(p.name)}</div><div class="pr">${money(p.sale_price)}</div><div class="st">${svc ? 'послуга' : 'залишок ' + qtyf(q) + ' ' + esc(p.unit)}</div></div>`;
        }).join('');
    }
    $('#pt').innerHTML = html || `<div class="empty">${hidden ? 'У цій категорії зараз немає товарів на залишку' : 'Нічого не знайдено'}</div>`;
    if ($('#ptmore')) $('#ptmore').innerHTML = POS.cat === 'bq' || s ? '' : POS.all
      ? `<button class="s ghost" onclick="POS.all=false;PAGES.pos.tiles()">${ic('filter', 'sm')} Показувати лише те, що є на залишку</button>`
      : hidden ? `<button class="s" onclick="POS.all=true;PAGES.pos.tiles()">${ic('eye', 'sm')} Показати всі товари: ще ${hidden} без залишку</button>` : '';
  },
  addProduct(id) {
    const p = prod(id); const ex = POS.cart.find(c => c.product_id === id);
    if (ex) ex.qty = num(ex.qty) + 1; else POS.cart.push({ product_id: id, name: p.name, qty: 1, price: +p.sale_price });
    this.cartRender();
  },
  addBouquet(id) {
    const b = POS.bouquets.find(x => x.id === id); if (!b || POS.cart.find(c => c.bouquet_id === id)) return;
    POS.cart.push({ bouquet_id: id, name: b.name, qty: 1, price: +b.price }); this.cartRender(); this.tiles();
  },
  free() {
    const m = modal('Довільна позиція', `<div class="form"><label class="f">Назва<input id="fn" value="Букет"></label><label class="f">Ціна<input id="fp" type="number"></label></div><button class="p" style="margin-top:12px" id="fa">Додати</button>`);
    $('#fa', m.el).onclick = () => { POS.cart.push({ name: $('#fn', m.el).value || 'Позиція', qty: 1, price: num($('#fp', m.el).value) }); m.close(); this.cartRender(); };
  },
  totals() {
    const sub = POS.cart.reduce((a, c) => a + num(c.qty) * num(c.price), 0);
    const disc = num(POS.discount); const bonus = num(POS.bonus);
    return { sub, disc, bonus, total: Math.max(sub - disc - bonus, 0) };
  },
  cartRender() {
    const t = this.totals(), c = POS.client; this.bar(t);
    const maxBonus = c ? Math.min(+c.bonus_balance, t.sub * (S.settings.loyalty?.max_pay_pct ?? 30) / 100) : 0;
    $('#cart').innerHTML = `<div class="row"><h3 class="sp" style="margin:0">Чек${POS.order ? ` для замовлення №${POS.order.number}` : ''}</h3>${POS.cart.length || POS.order ? '<button class="s ghost" onclick="PAGES.pos.clear()">Очистити</button>' : ''}</div>
      ${POS.cart.map((c, i) => `<div class="cline"><div class="n">${esc(c.name)}</div>
        <input type="number" step="any" value="${c.qty}" ${c.bouquet_id ? 'disabled' : ''} oninput="POS.cart[${i}].qty=this.value;PAGES.pos.sum()">×
        <input type="number" step="0.01" value="${c.price}" oninput="POS.cart[${i}].price=this.value;PAGES.pos.sum()">
        <button class="s i d" aria-label="Прибрати" onclick="POS.cart.splice(${i},1);PAGES.pos.cartRender();PAGES.pos.tiles()">${ic('x', 'sm')}</button></div>`).join('') || `<div class="empty">${ic('shopping-basket')}Додайте товари або букет з вітрини</div>`}
      <div style="margin-top:10px" class="grid">
        <div class="row">${c ? `<span class="sp">${ic('user', 'sm')} <b>${esc(c.name || c.phone)}</b> <span class="small muted">${esc(c.phone || '')}, бонуси ${money(c.bonus_balance)}${+c.discount_pct ? `, знижка ${c.discount_pct}%` : ''}</span></span><button class="s i ghost" aria-label="Прибрати клієнта" onclick="POS.client=null;POS.bonus=0;PAGES.pos.cartRender()">${ic('x', 'sm')}</button>`
          : `<input id="pc" class="sp" placeholder="Клієнт: телефон або ім'я" onkeydown="if(event.key==='Enter')PAGES.pos.findClient()"><button class="s" onclick="PAGES.pos.findClient()">Знайти</button>`}</div>
        <div class="row"><label class="f sp">Знижка, ₴<input type="number" value="${POS.discount || ''}" oninput="POS.discount=this.value;PAGES.pos.sum()"></label>
          <label class="f sp">Промокод<input value="${esc(POS.promo)}" oninput="POS.promo=this.value.trim()"></label></div>
        ${c && maxBonus > 0 ? `<label class="f">Оплатити бонусами (макс. ${money(maxBonus)})<input type="number" max="${r2(maxBonus)}" value="${POS.bonus || ''}" oninput="POS.bonus=Math.min(num(this.value),${r2(maxBonus)});PAGES.pos.sum()"></label>` : ''}
        <div class="chips">${Object.entries(PAY).filter(([k]) => k !== 'mixed').map(([k, v]) => `<button class="${POS.method === k ? 'on' : ''}" onclick="POS.method='${k}';PAGES.pos.cartRender()">${v}</button>`).join('')}</div>
        <label class="f">ФОП<select onchange="POS.entity=this.value">${opt(S.entities, POS.entity, 'name', '—')}</select></label>
        <div class="row"><span class="sp muted" id="psub">${t.disc || t.bonus ? `${money(t.sub)} − ${money(t.disc + t.bonus)}` : ''}</span><span class="total" id="ptot">${money(t.total)}</span></div>
        <div class="row"><button onclick="PAGES.pos.iban()" ${POS.cart.length ? '' : 'disabled'}>${ic('link', 'sm')} Оплата за посиланням</button><span class="sp"></span>
          <button class="p big" onclick="PAGES.pos.checkout(this)" ${POS.cart.length ? '' : 'disabled'}>Провести продаж</button></div>
      </div>`;
  },
  sum() { const t = this.totals(); $('#ptot').textContent = money(t.total); $('#psub').textContent = t.disc || t.bonus ? `${money(t.sub)} − ${money(t.disc + t.bonus)}` : ''; this.bar(t); },
  // на телефоні чек лежить під товарами: кнопка внизу показує суму і веде до чека
  bar(t = this.totals()) { const el = $('#cartbar'); if (!el) return; const n = POS.cart.length; el.innerHTML = n ? `<button class="p" onclick="document.querySelector('#cart').scrollIntoView({behavior:'smooth',block:'start'})">${ic('shopping-basket', 'sm')} Чек: ${n} поз., ${money(t.total)}</button>` : ''; },
  async findClient() {
    const v = ($('#pc')?.value || '').trim(); if (!v) return;
    const digits = v.replace(/\D/g, '');
    let rows = await q(digits.length >= 5 ? sb.from('clients').select('*').ilike('phone', `%${digits.slice(-9)}%`).limit(10) : sb.from('clients').select('*').ilike('name', `%${v}%`).limit(10));
    if (rows.length === 1) return this.setClient(rows[0]);
    const m = modal('Клієнт', `${rows.map(r => `<div class="row cline"><span class="sp">${esc(r.name)} <span class="muted small">${esc(r.phone)}</span></span><button class="s" data-id="${r.id}">Обрати</button></div>`).join('') || '<p class="muted">Не знайдено</p>'}
      <h3>Новий клієнт</h3><div class="form"><label class="f">Ім'я<input id="nn" value="${digits.length >= 5 ? '' : esc(v)}"></label><label class="f">Телефон<input id="np" value="${digits.length >= 5 ? esc(v) : ''}"></label></div><button class="p" style="margin-top:12px" id="nb">Створити</button>`);
    $$('[data-id]', m.el).forEach(b => b.onclick = () => { this.setClient(rows.find(r => r.id === b.dataset.id)); m.close(); });
    $('#nb', m.el).onclick = async () => {
      const c = await q(sb.from('clients').insert({ name: $('#nn', m.el).value, phone: PAGES.clients.normPhone($('#np', m.el).value), source: 'offline' }).select().single());
      this.setClient(c); m.close();
    };
  },
  setClient(c) {
    POS.client = c;
    if (+c.discount_pct && !num(POS.discount)) POS.discount = r2(this.totals().sub * c.discount_pct / 100);
    this.cartRender();
  },
  iban() { showIbanModal(POS.entity, this.totals().total, POS.order ? `Оплата за квіткову продукцію, замовлення №${POS.order.number}` : undefined); },
  async checkout(btn) {
    btn.disabled = true;
    try {
      const t = this.totals();
      const res = await q(sb.rpc('create_sale', { p: {
        shop_id: S.shop, legal_entity_id: POS.entity || null, client_id: POS.client?.id || null, order_id: POS.order?.id || null,
        channel: POS.order?.channel || 'offline', payment_method: POS.method, discount: t.disc, bonus_used: t.bonus, promo_code: POS.promo,
        items: POS.cart.map(c => ({ product_id: c.product_id || null, bouquet_id: c.bouquet_id || null, name: c.name, qty: num(c.qty), price: num(c.price) })),
      } }));
      const fromOrder = POS.order;
      this.clear(true);
      if (location.hash.startsWith('#/pos/')) history.replaceState(null, '', '#/pos');
      await route();
      const m = modal(`Продаж №${res.number} проведено`, `<p class="total" style="margin:0 0 14px">${money(res.total)}</p>
        <div class="row"><button onclick="PAGES.finance.fiscalize('${res.id}')">${ic('receipt', 'sm')} Фіскальний чек (Checkbox)</button><button onclick="PAGES.finance.printSale('${res.id}')">${ic('printer', 'sm')} Друк</button>
        ${fromOrder ? `<a class="btn" href="#/orders">${ic('arrow-left', 'sm')} До замовлень</a>` : ''}<span class="sp"></span><button class="p" id="ok">Новий продаж</button></div>`);
      $('#ok', m.el).onclick = () => m.close();
    } catch (e) { btn.disabled = false; }
  },
  clear(silent) { Object.assign(POS, { cart: [], client: null, order: null, discount: 0, promo: '', bonus: 0, method: 'cash' }); if (!silent) { if (location.hash.startsWith('#/pos/')) location.hash = '#/pos'; else route(); } },
  async loadOrder(id) {
    const o = await q(sb.from('orders').select('*, order_items(*), clients(*)').eq('id', id).single());
    this.clear(true);
    POS.order = o; POS.client = o.clients || null; POS.discount = +o.discount || 0;
    if (o.shop_id !== S.shop) { S.shop = o.shop_id; localStorage.setItem('crm_shop', o.shop_id); }
    if (o.legal_entity_id) POS.entity = o.legal_entity_id;
    POS.cart = o.order_items.map(i => ({ product_id: i.product_id, bouquet_id: i.bouquet_id, name: i.name, qty: +i.qty, price: +i.price }));
    if (+o.delivery_fee) {
      const svc = S.products.find(p => p.kind === 'service' && /доставк/i.test(p.name));
      POS.cart.push({ product_id: svc?.id || null, name: 'Доставка', qty: 1, price: +o.delivery_fee });
    }
    if (+o.paid > 0) toast(`Вже сплачено ${money(o.paid)}`, 'err');
  },
};
