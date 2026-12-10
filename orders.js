/* ===== Замовлення і календар ===== */
'use strict';
PAGES.orders = {
  view: 'list', calMode: 'month', date: localDate(), status: 'active', all: false,
  async render(el, id) {
    el.innerHTML = `<div class="page-head"><h1>Замовлення</h1><button class="p" onclick="PAGES.orders.edit()">${ic('plus', 'sm')} Замовлення</button></div>
      <div class="row" style="margin-bottom:10px">
        <div class="chips"><button class="${this.view === 'list' ? 'on' : ''}" onclick="PAGES.orders.view='list';route()">Список</button><button class="${this.view === 'cal' ? 'on' : ''}" onclick="PAGES.orders.view='cal';route()">Календар</button></div>
        ${this.view === 'cal' ? `<div class="chips"><button class="${this.calMode === 'month' ? 'on' : ''}" onclick="PAGES.orders.calMode='month';route()">Місяць</button><button class="${this.calMode === 'week' ? 'on' : ''}" onclick="PAGES.orders.calMode='week';route()">Тиждень</button></div>` : ''}
        <button class="i" aria-label="${this.view === 'cal' ? (this.calMode === 'month' ? 'Попередній місяць' : 'Попередній тиждень') : 'Попередній день'}" onclick="PAGES.orders.shift(-1)">${ic('chevron-left')}</button><input type="date" aria-label="Дата" value="${this.date}" onchange="PAGES.orders.date=this.value||localDate();route()"><button class="i" aria-label="${this.view === 'cal' ? (this.calMode === 'month' ? 'Наступний місяць' : 'Наступний тиждень') : 'Наступний день'}" onclick="PAGES.orders.shift(1)">${ic('chevron-right')}</button>
        <button onclick="PAGES.orders.date=localDate();route()">Сьогодні</button>
        ${this.view === 'list' ? `<select aria-label="Статус" onchange="PAGES.orders.status=this.value;route()">${optKV({ active: 'Активні', all: 'Усі', ...OSTATUS }, this.status)}</select>
        <label class="small"><input type="checkbox" ${this.all ? 'checked' : ''} onchange="PAGES.orders.all=this.checked;route()"> усі дати</label>` : ''}
        ${S.shops.length > 1 ? `<label class="small"><input type="checkbox" id="osh" ${this.allShops ? 'checked' : ''} onchange="PAGES.orders.allShops=this.checked;route()"> усі магазини</label>` : ''}
      </div><div id="ol"></div>`;
    if (this.view === 'cal') await this.calendar($('#ol', el)); else await this.list($('#ol', el));
    if (id) this.open(id);
  },
  // стрілки: у списку — день, у календарі — тиждень або місяць
  shift(dir) {
    if (this.view === 'cal' && this.calMode === 'month') { const d = new Date(this.date + 'T12:00:00'); d.setDate(1); d.setMonth(d.getMonth() + dir); this.date = localDate(d); }
    else this.date = addDays(this.date, dir * (this.view === 'cal' ? 7 : 1));
    route();
  },
  base() {
    let r = sb.from('orders').select('*, clients(name,phone)');
    if (!this.allShops) r = r.eq('shop_id', S.shop);
    if (S.profile.role === 'courier') r = r.eq('courier_id', S.user.id);
    return r;
  },
  async list(box) {
    let r = this.base();
    if (!this.all) r = r.eq('due_date', this.date);
    if (this.status === 'active') r = r.not('status', 'in', '(done,cancelled)'); else if (this.status !== 'all') r = r.eq('status', this.status);
    const rows = await q(r.order('due_date').order('due_time').limit(500));
    box.innerHTML = rows.length ? `<div class="card tw"><table><tr><th>№</th><th>Коли</th><th>Отримувач / адреса</th><th>Клієнт</th><th class="num">Сума</th><th>Оплата</th><th>Статус</th></tr>
      ${rows.map(o => `<tr class="click" onclick="PAGES.orders.open('${o.id}')"><td><b>${o.number}</b><div class="small muted">${esc(o.brand || chanLabel(o.channel))}</div></td>
        <td>${dd(o.due_date)}<div class="small">${esc(o.due_time || '')}</div></td>
        <td>${esc(o.recipient_name || '')}<div class="small muted">${o.delivery_type === 'pickup' ? 'Самовивіз' : esc(o.address || '')}</div>${o.external_ref ? `<div class="small muted">${esc(o.external_ref)}</div>` : ''}</td>
        <td>${esc(o.clients?.name || '')}<div class="small muted">${esc(o.clients?.phone || '')}</div></td>
        <td class="num">${money(o.total)}</td><td>${+o.paid >= +o.total && +o.total > 0 ? '<span class="tag">сплачено</span>' : +o.paid > 0 ? '<span class="tag w">частково</span>' : '<span class="tag e">ні</span>'}</td>
        <td><span class="tag ${OSTATUS_TAG[o.status]}">${OSTATUS[o.status]}</span></td></tr>`).join('')}</table></div>` : `<div class="card empty">${ic('calendar-check')}${this.all ? 'Замовлень немає' : 'На ' + dd(this.date) + ' замовлень немає'}</div>`;
  },
  async calendar(box) {
    const month = this.calMode === 'month';
    const d = new Date(this.date + 'T12:00:00');
    let start, n;
    if (month) {      // повні тижні, що накривають місяць: від понеділка до неділі
      const first = new Date(d.getFullYear(), d.getMonth(), 1, 12), lead = (first.getDay() + 6) % 7;
      start = addDays(localDate(first), -lead); n = Math.ceil((lead + new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()) / 7) * 7;
    } else { start = addDays(this.date, -((d.getDay() + 6) % 7)); n = 7; }
    const days = [...Array(n)].map((_, i) => addDays(start, i));
    const rows = await q(this.base().gte('due_date', days[0]).lte('due_date', days[n - 1]).neq('status', 'cancelled').order('due_time').limit(1000));
    const by = {}; rows.forEach(o => (by[o.due_date] = by[o.due_date] || []).push(o));
    const t = localDate(), cur = this.date.slice(0, 7), max = month ? 3 : 99;
    const title = d.toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' }).replace(/\s*р\.?$/, '');
    const inMonth = rows.filter(o => o.due_date.slice(0, 7) === cur);
    box.innerHTML = `${month ? `<div class="cal-top"><b>${title[0].toUpperCase() + title.slice(1)}</b><span class="muted small">${inMonth.length ? `${inMonth.length} зам., ${money(inMonth.reduce((a, o) => a + +o.total, 0))}` : 'замовлень немає'}</span></div>
      <div class="cal-wd" aria-hidden="true">${['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'].map(w => `<span>${w}</span>`).join('')}</div>` : ''}
      <div class="cal ${month ? 'month' : 'week'}">${days.map(day => { const os = by[day] || []; const dt = new Date(day + 'T12:00:00');
        const full = dt.toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'short' });
        return `<div class="d ${day === t ? 't' : ''} ${month && day.slice(0, 7) !== cur ? 'out' : ''} ${os.length ? 'has' : ''}" data-n="${os.length || ''}" title="${full}${os.length ? ': ' + os.length + ' зам.' : ''}" onclick="PAGES.orders.date='${day}';PAGES.orders.view='list';route()">
          <div class="dh"><b>${month ? dt.getDate() : full}</b>${os.length ? `<span class="muted">${os.length} зам., ${money(os.reduce((a, o) => a + +o.total, 0))}</span>` : ''}</div>
          ${os.slice(0, max).map(o => `<div class="o ${OSTATUS_TAG[o.status] || ''}" title="${esc(OSTATUS[o.status] || '')}" onclick="event.stopPropagation();PAGES.orders.open('${o.id}')">${esc(String(o.due_time || '').slice(0, 5))} ${esc(o.recipient_name || o.clients?.name || '№' + o.number)}</div>`).join('')}
          ${os.length > max ? `<div class="more">ще ${os.length - max}</div>` : ''}</div>`; }).join('')}</div>`;
  },
  async open(id) {
    const o = await q(sb.from('orders').select('*, order_items(*), clients(*)').eq('id', id).single());
    const debt = r2(+o.total - +o.paid);
    const courier = S.profile.role === 'courier';
    const m = modal(`Замовлення №${o.number}`, `
      <div class="row"><span class="tag ${OSTATUS_TAG[o.status]}">${OSTATUS[o.status]}</span><span class="tag g">${esc(chanLabel(o.channel))}</span>${o.brand ? `<span class="tag r">${esc(o.brand)}</span>` : ''}<span class="tag g">${esc(shopName(o.shop_id))}</span>${(o.labels || []).map(l => `<span class="tag g">${esc(l)}</span>`).join('')}</div>
      ${o.external_ref ? `<div class="note" style="margin-top:10px">${esc(o.external_ref)}: замовлення ведеться у Flora24, CRM підтягує зміни звідти щогодини. Правки, зроблені тут, наступне оновлення перезапише.</div>` : ''}
      <table style="margin-top:10px">
        <tr><td class="muted">Коли</td><td><b>${dd(o.due_date)} ${esc(o.due_time || '')}</b>, ${o.delivery_type === 'pickup' ? 'самовивіз' : 'доставка'}</td></tr>
        <tr><td class="muted">Клієнт</td><td>${esc(o.clients?.name || '')} <a href="tel:${esc(o.clients?.phone)}">${esc(o.clients?.phone || '')}</a></td></tr>
        <tr><td class="muted">Отримувач</td><td>${esc(o.recipient_name || '')} <a href="tel:${esc(o.recipient_phone)}">${esc(o.recipient_phone || '')}</a></td></tr>
        ${o.address ? `<tr><td class="muted">Адреса</td><td>${esc(o.address)} <a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}">${ic('map-pin', 'sm')} мапа</a></td></tr>` : ''}
        ${o.card_text ? `<tr><td class="muted">Листівка</td><td><i>${esc(o.card_text)}</i></td></tr>` : ''}
        ${o.comment ? `<tr><td class="muted">Коментар</td><td>${esc(o.comment)}</td></tr>` : ''}
        <tr><td class="muted">Склад</td><td>${o.order_items.map(i => `${esc(i.name)} × ${qtyf(i.qty)} — ${money(i.qty * i.price)}`).join('<br>')}${+o.delivery_fee ? `<br>Доставка — ${money(o.delivery_fee)}` : ''}${+o.discount ? `<br>Знижка −${money(o.discount)}` : ''}</td></tr>
        <tr><td class="muted">Разом</td><td><b>${money(o.total)}</b>, сплачено ${money(o.paid)}${debt > 0 ? `, <span style="color:var(--err)">борг ${money(debt)}</span>` : ''}</td></tr>
        ${o.courier_id ? `<tr><td class="muted">Кур'єр</td><td>${esc(staffName(o.courier_id))}</td></tr>` : ''}
      </table>
      ${o.photo_url ? `<img src="${esc(o.photo_url)}" alt="Фотозвіт" style="max-width:100%;border-radius:12px;margin-top:10px">` : ''}
      <h3>Статус</h3><div class="chips">${Object.entries(OSTATUS).map(([k, v]) => `<button class="${o.status === k ? 'on' : ''}" data-st="${k}">${v}</button>`).join('')}</div>
      <div class="row" style="margin-top:14px">
        ${courier ? '' : `<button onclick="PAGES.orders.edit('${o.id}')">${ic('pencil', 'sm')} Редагувати</button>
        ${debt > 0 ? `<a class="btn p" href="#/pos/${o.id}">${ic('receipt-text', 'sm')} Провести оплату (${money(debt)})</a><button onclick="showIbanModal('${o.legal_entity_id || ''}',${debt},'Оплата за квіткову продукцію, замовлення №${o.number}')">${ic('link', 'sm')} Оплата за посиланням</button>` : ''}`}
        <label class="btn">${ic('camera', 'sm')} Фотозвіт<input type="file" accept="image/*" capture="environment" hidden id="oph"></label>
        <button onclick="PAGES.orders.copyCourier('${o.id}')">${ic('clipboard-list', 'sm')} Для кур'єра</button>
      </div>`, { wide: true });
    m.o = o;
    $$('[data-st]', m.el).forEach(b => b.onclick = async () => {
      const upd = { status: b.dataset.st }; if (b.dataset.st === 'done') upd.completed_at = new Date().toISOString();
      await q(sb.from('orders').update(upd).eq('id', id));
      const bs = o.order_items.filter(i => i.bouquet_id).map(i => i.bouquet_id);
      if (b.dataset.st === 'cancelled' && bs.length) await q(sb.from('bouquets').update({ status: 'showcase' }).in('id', bs).eq('status', 'reserved'));
      m.close(); toast('Статус змінено'); route();
    });
    $('#oph', m.el).onchange = async e => { const f = e.target.files[0]; if (!f) return; const url = await uploadPhoto(f, 'orders'); await q(sb.from('orders').update({ photo_url: url }).eq('id', id)); m.close(); this.open(id); toast('Фото збережено'); };
    this._last = o;
  },
  copyCourier(id) {
    const o = this._last; if (!o || o.id !== id) return;
    copy(`Замовлення №${o.number}\n${dd(o.due_date)} ${o.due_time || ''}\n${o.delivery_type === 'pickup' ? 'САМОВИВІЗ' : 'Адреса: ' + (o.address || '')}\nОтримувач: ${o.recipient_name || ''} ${o.recipient_phone || ''}\n${o.card_text ? 'Листівка: ' + o.card_text + '\n' : ''}${o.comment ? 'Коментар: ' + o.comment + '\n' : ''}${+o.total > +o.paid ? 'Взяти оплату: ' + r2(o.total - o.paid) + ' грн' : 'Оплачено'}`);
  },
  // pre — початкові дані для нового замовлення (напр. з переписки): { channel, name, phone, instagram }
  async edit(id, pre) {
    let o = { shop_id: S.shop, channel: pre?.channel || 'instagram', status: 'new', delivery_type: 'delivery', due_date: this.date, order_items: [], delivery_fee: S.settings.store?.delivery_fee || 0, discount: 0 };
    if (id) o = await q(sb.from('orders').select('*, order_items(*), clients(*)').eq('id', id).single());
    const items = o.order_items.map(i => ({ product_id: i.product_id, bouquet_id: i.bouquet_id, name: i.name, qty: +i.qty, price: +i.price }));
    const bq = await q(sb.from('bouquets').select('id,name,price,number,status').eq('shop_id', o.shop_id).in('status', ['showcase', 'reserved']));
    let client = o.clients || null;
    const m = modal(id ? `Замовлення №${o.number}` : 'Нове замовлення', `<form id="of">
      <div class="form">
        <label class="f">Магазин<select name="shop_id">${opt(S.shops, o.shop_id)}</select></label>
        <label class="f">ФОП<select name="legal_entity_id">${opt(S.entities, o.legal_entity_id, 'name', '—')}</select></label>
        <label class="f">Канал<select name="channel">${optKV(CHANNEL, CHANNEL[o.channel] ? o.channel : 'other')}</select></label>
        <label class="f">Статус<select name="status">${optKV(OSTATUS, o.status)}</select></label>
      </div>
      <h3>Клієнт (замовник)</h3>
      <div class="form"><label class="f">Телефон<input id="ocp" value="${esc(client?.phone || pre?.phone || '')}" placeholder="+380…" inputmode="tel"></label><label class="f">Ім'я<input id="ocn" value="${esc(client?.name || pre?.name || '')}"></label><label class="f">Instagram<input id="oci" value="${esc(client?.instagram || pre?.instagram || '')}"></label></div>
      <div class="small muted" id="och"></div>
      <h3>Доставка</h3>
      <div class="form">
        <label class="f">Тип<select name="delivery_type">${optKV({ delivery: 'Доставка', pickup: 'Самовивіз' }, o.delivery_type)}</select></label>
        <label class="f">Дата<input type="date" name="due_date" value="${esc(o.due_date || '')}"></label>
        <label class="f">Час / інтервал<input name="due_time" value="${esc(o.due_time || '')}" placeholder="14:00–16:00"></label>
        <label class="f">Отримувач<input name="recipient_name" value="${esc(o.recipient_name || '')}"></label>
        <label class="f">Телефон отримувача<input name="recipient_phone" value="${esc(o.recipient_phone || '')}"></label>
        <label class="f">Кур'єр<select name="courier_id">${opt(S.staff.filter(s => s.active), o.courier_id, 'full_name', '—')}</select></label>
      </div>
      <label class="f" style="margin-top:8px">Адреса<input name="address" value="${esc(o.address || '')}"></label>
      <label class="f" style="margin-top:8px">Текст листівки<textarea name="card_text">${esc(o.card_text || '')}</textarea></label>
      <label class="f">Коментар<textarea name="comment">${esc(o.comment || '')}</textarea></label>
      </form>
      <h3>Склад замовлення</h3>
      <div class="row"><input id="oip" class="sp" list="oidl" placeholder="Товар…"><datalist id="oidl">${S.products.filter(p => p.is_active).map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>
        <select id="oib"><option value="">Букет з вітрини…</option>${bq.map(b => `<option value="${b.id}">№${b.number} ${esc(b.name)} — ${money(b.price)}${b.status === 'reserved' ? ' (резерв)' : ''}</option>`).join('')}</select>
        <button id="oif">${ic('plus', 'sm')} Довільна</button></div>
      <div id="oil"></div>
      <div class="form" style="margin-top:8px"><label class="f">Доставка, ₴<input id="odf" type="number" value="${o.delivery_fee}"></label><label class="f">Знижка, ₴<input id="odc" type="number" value="${o.discount}"></label><div class="f"><span>Разом</span><b class="total" id="ot"></b></div></div>
      <div class="row" style="margin-top:14px"><button class="p" id="osv">Зберегти замовлення</button>${id ? `<span class="sp"></span><button class="d" id="odl">${ic('trash-2', 'sm')} Видалити</button>` : ''}</div>`, { wide: true });
    const render = () => {
      $('#oil', m.el).innerHTML = `<table class="lines">${items.map((it, i) => `<tr><td><input class="wide" value="${esc(it.name)}" data-k="name" data-i="${i}" aria-label="Назва"></td><td><input type="number" step="any" value="${it.qty}" data-k="qty" data-i="${i}" ${it.bouquet_id ? 'disabled' : ''}></td><td><input type="number" step="0.01" value="${it.price}" data-k="price" data-i="${i}"></td><td><button class="s i d" data-d="${i}" aria-label="Прибрати">${ic('x', 'sm')}</button></td></tr>`).join('')}</table>`;
      $$('#oil input', m.el).forEach(inp => inp.oninput = () => { items[inp.dataset.i][inp.dataset.k] = inp.dataset.k === 'name' ? inp.value : num(inp.value); total(); });
      $$('#oil [data-d]', m.el).forEach(b => b.onclick = () => { items.splice(+b.dataset.d, 1); render(); });
      total();
    };
    const total = () => { const s = items.reduce((a, i) => a + num(i.qty) * num(i.price), 0); $('#ot', m.el).textContent = money(s + num($('#odf', m.el).value) - num($('#odc', m.el).value)); };
    $('#odf', m.el).oninput = total; $('#odc', m.el).oninput = total;
    $('#oip', m.el).onchange = e => { const p = S.products.find(x => x.name === e.target.value); if (p) { items.push({ product_id: p.id, name: p.name, qty: 1, price: +p.sale_price }); e.target.value = ''; render(); } };
    $('#oib', m.el).onchange = e => { const b = bq.find(x => x.id === e.target.value); if (b && !items.find(i => i.bouquet_id === b.id)) { items.push({ bouquet_id: b.id, name: b.name, qty: 1, price: +b.price }); render(); } e.target.value = ''; };
    $('#oif', m.el).onclick = () => { items.push({ name: 'Букет', qty: 1, price: 0 }); render(); };
    $('#ocp', m.el).onchange = async e => {
      const ph = PAGES.clients.normPhone(e.target.value); if (ph.length < 10) return;
      const c = await q(sb.from('clients').select('*').eq('phone', ph).maybeSingle());
      if (c) { client = c; $('#ocn', m.el).value = c.name || ''; $('#oci', m.el).value = c.instagram || ''; $('#och', m.el).textContent = `Постійний клієнт, бонуси ${money(c.bonus_balance)}${+c.discount_pct ? ', знижка ' + c.discount_pct + '%' : ''}`; }
      else { client = null; $('#och', m.el).textContent = 'Новий клієнт — буде створений'; }
    };
    render();
    if (pre?.phone) $('#ocp', m.el).dispatchEvent(new Event('change'));
    $('#osv', m.el).onclick = async e => {
      e.target.disabled = true;
      try {
        const f = formData($('#of', m.el));
        Object.keys(f).forEach(k => { if (f[k] === '') f[k] = null; });
        const ph = PAGES.clients.normPhone($('#ocp', m.el).value);
        if (ph.length >= 10) {
          const patch = { name: $('#ocn', m.el).value || null, instagram: $('#oci', m.el).value || null };
          if (client && client.phone === ph) { await q(sb.from('clients').update(patch).eq('id', client.id)); }
          else { client = await q(sb.from('clients').upsert({ phone: ph, ...patch, source: f.channel }, { onConflict: 'phone' }).select().single()); }
        }
        f.client_id = client?.id || null;
        const sub = items.reduce((a, i) => a + num(i.qty) * num(i.price), 0);
        Object.assign(f, { subtotal: r2(sub), delivery_fee: num($('#odf', m.el).value), discount: num($('#odc', m.el).value) });
        f.total = r2(f.subtotal + f.delivery_fee - f.discount);
        let oid = id;
        if (id) await q(sb.from('orders').update(f).eq('id', id));
        else { f.created_by = S.user.id; oid = (await q(sb.from('orders').insert(f).select('id').single())).id; }
        const prevB = (o.order_items || []).filter(i => i.bouquet_id).map(i => i.bouquet_id);
        await q(sb.from('order_items').delete().eq('order_id', oid));
        if (items.length) await q(sb.from('order_items').insert(items.map(i => ({ order_id: oid, product_id: i.product_id || null, bouquet_id: i.bouquet_id || null, name: i.name, qty: num(i.qty) || 1, price: num(i.price) }))));
        const nowB = items.filter(i => i.bouquet_id).map(i => i.bouquet_id);
        const freed = prevB.filter(b => !nowB.includes(b));
        if (nowB.length) await q(sb.from('bouquets').update({ status: 'reserved' }).in('id', nowB).eq('status', 'showcase'));
        if (freed.length) await q(sb.from('bouquets').update({ status: 'showcase' }).in('id', freed).eq('status', 'reserved'));
        m.close(); toast('Замовлення збережено'); route();
      } catch (err) { e.target.disabled = false; if (!err?.code) { toast(err.message || 'Не вдалося зберегти', 'err'); App.logError('Замовлення: ' + err.message, err.stack); } }
    };
    if (id) $('#odl', m.el).onclick = async () => {
      if (!(await confirmBox('Видалити замовлення?', { ok: 'Видалити', danger: true }))) return;
      const bs = o.order_items.filter(i => i.bouquet_id).map(i => i.bouquet_id);
      if (bs.length) await q(sb.from('bouquets').update({ status: 'showcase' }).in('id', bs).eq('status', 'reserved'));
      await q(sb.from('orders').delete().eq('id', id)); m.close(); route();
    };
  },
};
