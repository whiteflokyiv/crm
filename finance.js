/* ===== Фінанси, аналітика, імпорт ===== */
'use strict';
PAGES.finance = {
  tab: 'sales', from: localDate(), to: localDate(),
  async render(el) {
    const tabs = { sales: 'Продажі', cash: 'Каса за період', expenses: 'Витрати' };
    el.innerHTML = `<h1>Фінанси · ${esc(shopName(S.shop))}</h1><div class="tabs">${Object.entries(tabs).map(([k, v]) => `<button class="${this.tab === k ? 'on' : ''}" onclick="PAGES.finance.tab='${k}';route()">${v}</button>`).join('')}</div>
      <div class="row" style="margin-bottom:10px">${periodPicker('PAGES.finance')}</div><div id="fb"></div>`;
    await this[this.tab]($('#fb', el));
  },
  async sales(box) {
    const rows = await q(sb.from('sales').select('*, clients(name,phone), sale_items(name,qty,price)').eq('shop_id', S.shop).gte('created_at', this.from + 'T00:00:00').lt('created_at', addDays(this.to, 1) + 'T00:00:00').order('created_at', { ascending: false }).limit(1000));
    const ok = rows.filter(r => r.status === 'completed');
    box.innerHTML = `<div class="small muted">Чеків ${ok.length} · виручка <b>${money(ok.reduce((a, r) => a + +r.total, 0))}</b> · валовий прибуток <b>${money(ok.reduce((a, r) => a + r.total - r.cost_total, 0))}</b></div>
      <div class="card tw" style="margin-top:8px"><table><tr><th>№</th><th>Час</th><th>Позиції</th><th>Клієнт</th><th>Оплата</th><th>Продавець</th><th class="num">Сума</th><th></th></tr>
      ${rows.map(s => `<tr style="${s.status === 'refunded' ? 'opacity:.5' : ''}"><td>${s.number}</td><td class="small">${dt(s.created_at)}</td><td class="small">${s.sale_items.map(i => `${esc(i.name)}×${qtyf(i.qty)}`).join(', ')}</td><td class="small">${esc(s.clients?.name || '')}</td><td>${PAY[s.payment_method]}</td><td class="small">${esc(staffName(s.created_by))}</td>
        <td class="num">${money(s.total)}${+s.discount + +s.bonus_used ? `<div class="small muted">−${money(+s.discount + +s.bonus_used)}</div>` : ''}</td>
        <td>${s.status === 'refunded' ? '<span class="tag e">повернення</span>' : `<button class="s" onclick="PAGES.finance.printSale('${s.id}')">🖨</button>${s.fiscal_id ? ' <span class="tag">фіск.</span>' : ''} ${isOwner() ? `<button class="s d" onclick="PAGES.finance.refund('${s.id}')">↩</button>` : ''}`}</td></tr>`).join('')}</table></div>`;
  },
  async refund(id) { if (!(await confirmBox('Оформити повернення? Товар повернеться на склад, бонуси скоригуються.'))) return; await q(sb.rpc('refund_sale', { p_id: id })); toast('Повернення оформлено'); route(); },
  async cash(box) {
    const [pays, exps] = await Promise.all([
      q(sb.from('payments').select('*').eq('shop_id', S.shop).gte('created_at', this.from + 'T00:00:00').lt('created_at', addDays(this.to, 1) + 'T00:00:00').limit(5000)),
      q(sb.from('expenses').select('*').eq('shop_id', S.shop).gte('date', this.from).lte('date', this.to)),
    ]);
    const byM = {}; pays.forEach(p => byM[p.method] = (byM[p.method] || 0) + +p.amount);
    const exM = {}; exps.forEach(e => exM[e.method || 'cash'] = (exM[e.method || 'cash'] || 0) + +e.amount);
    const byE = {}; pays.forEach(p => { const k = S.entities.find(e => e.id === p.legal_entity_id)?.name || 'Без ФОП'; byE[k] = (byE[k] || 0) + +p.amount; });
    box.innerHTML = `<div class="grid g2"><div class="card"><h3>Надходження за способом оплати</h3><table><tr><th>Спосіб</th><th class="num">Надійшло</th><th class="num">Витрати</th><th class="num">Залишок</th></tr>
      ${Object.keys({ ...byM, ...exM }).map(k => `<tr><td>${PAY[k] || k}</td><td class="num">${money(byM[k] || 0)}</td><td class="num">${money(exM[k] || 0)}</td><td class="num"><b>${money((byM[k] || 0) - (exM[k] || 0))}</b></td></tr>`).join('')}</table>
      <p class="small muted">«Готівка: залишок» — скільки має бути в касі за період (без розмінної суми).</p></div>
      <div class="card"><h3>За ФОП</h3>${Object.entries(byE).map(([k, v]) => `<div class="row"><span class="sp">${esc(k)}</span><b>${money(v)}</b></div>`).join('') || '<div class="muted">—</div>'}<p class="small muted">Для контролю ліміту єдиного податку.</p></div></div>`;
  },
  async expenses(box) {
    const [rows, cats] = await Promise.all([
      q(sb.from('expenses').select('*').eq('shop_id', S.shop).gte('date', this.from).lte('date', this.to).order('date', { ascending: false })),
      q(sb.from('expense_categories').select('*').order('name')),
    ]);
    box.innerHTML = `<div class="card"><div class="form">
      <label class="f">Категорія<select id="ec">${opt(cats, '')}</select></label><label class="f">Сума<input id="ea" type="number"></label>
      <label class="f">Дата<input id="ed" type="date" value="${localDate()}"></label><label class="f">Спосіб<select id="em">${optKV(PAY, 'cash')}</select></label>
      <label class="f">Коментар<input id="en"></label></div><button class="p" style="margin-top:8px" id="eadd">+ Додати витрату</button></div>
      <div class="card tw" style="margin-top:10px"><table><tr><th>Дата</th><th>Категорія</th><th>Коментар</th><th>Спосіб</th><th class="num">Сума</th><th></th></tr>
      ${rows.map(e => `<tr><td>${dd(e.date)}</td><td>${esc(cats.find(c => c.id === e.category_id)?.name || '')}</td><td>${esc(e.note || '')}</td><td>${PAY[e.method] || ''}</td><td class="num">${money(e.amount)}</td><td><button class="s d" onclick="PAGES.finance.delExp('${e.id}')">✕</button></td></tr>`).join('')}
      <tr><td colspan="4"><b>Разом</b></td><td class="num"><b>${money(rows.reduce((a, e) => a + +e.amount, 0))}</b></td><td></td></tr></table></div>`;
    $('#eadd').onclick = async () => {
      if (!num($('#ea').value)) return toast('Вкажіть суму', 'err');
      await q(sb.from('expenses').insert({ shop_id: S.shop, category_id: $('#ec').value || null, amount: num($('#ea').value), date: $('#ed').value, method: $('#em').value, note: $('#en').value, created_by: S.user.id }));
      toast('Додано'); route();
    };
  },
  async delExp(id) { if (await confirmBox('Видалити витрату?')) { await q(sb.from('expenses').delete().eq('id', id)); route(); } },
  async printSale(id) {
    const s = await q(sb.from('sales').select('*, sale_items(*)').eq('id', id).single());
    const shop = S.shops.find(x => x.id === s.shop_id) || {}; const ent = S.entities.find(e => e.id === s.legal_entity_id);
    const w = window.open('', '_blank', 'width=380,height=600');
    w.document.write(`<html><head><title>Чек ${s.number}</title><style>body{font:13px monospace;width:280px;margin:10px}td{padding:2px 0}.r{text-align:right}</style></head><body>
      <center><b>${esc(shop.name || '')}</b><br>${esc(shop.address || '')}<br>${esc(ent?.name || '')}</center><hr>
      Чек №${s.number} · ${dt(s.created_at)}<hr><table width="100%">${s.sale_items.map(i => `<tr><td>${esc(i.name)}<br>${qtyf(i.qty)} × ${r2(i.price)}</td><td class="r">${r2(i.qty * i.price)}</td></tr>`).join('')}</table><hr>
      ${+s.discount ? `Знижка: −${r2(s.discount)}<br>` : ''}${+s.bonus_used ? `Бонусами: −${r2(s.bonus_used)}<br>` : ''}<b>РАЗОМ: ${r2(s.total)} грн</b><br>Оплата: ${PAY[s.payment_method]}<hr><center>Дякуємо! 🌷<br>Це не фіскальний чек</center>
      <script>print()<\/script></body></html>`);
    w.document.close();
  },
  async fiscalize(id) {
    toast('Відправка в Checkbox…');
    const { data, error } = await sb.functions.invoke('checkbox', { body: { sale_id: id } });
    if (error || data?.error) return toast('Checkbox: ' + (data?.error || error.message), 'err');
    toast('Фіскальний чек створено'); if (data.url) window.open(data.url, '_blank');
  },
};

function periodPicker(ctx) {
  const o = PAGES[ctx.split('.')[1]]; const t = localDate();
  const set = (f, to) => `${ctx}.from='${f}';${ctx}.to='${to}';route()`;
  const mStart = t.slice(0, 8) + '01';
  const pm = new Date(t.slice(0, 4), +t.slice(5, 7) - 2, 1); const pmS = localDate(pm); const pmE = addDays(mStart, -1);
  return `<input type="date" value="${o.from}" onchange="${ctx}.from=this.value;route()"> — <input type="date" value="${o.to}" onchange="${ctx}.to=this.value;route()">
    <div class="chips"><button onclick="${set(t, t)}">Сьогодні</button><button onclick="${set(addDays(t, -1), addDays(t, -1))}">Вчора</button><button onclick="${set(addDays(t, -6), t)}">7 днів</button><button onclick="${set(mStart, t)}">Цей місяць</button><button onclick="${set(pmS, pmE)}">Минулий місяць</button></div>`;
}

/* ===== Аналітика ===== */
PAGES.analytics = {
  from: addDays(localDate(), -29), to: localDate(), allShops: false, days: 14, cover: 7,
  async render(el, sub) {
    this.sub = sub || this.sub || 'report';
    el.innerHTML = `<h1>Аналітика</h1><div class="tabs"><button class="${this.sub === 'report' ? 'on' : ''}" onclick="location.hash='#/analytics/report'">Звіт</button><button class="${this.sub === 'restock' ? 'on' : ''}" onclick="location.hash='#/analytics/restock'">Що докупити</button></div>
      <div class="row" style="margin-bottom:10px">${this.sub === 'report' ? periodPicker('PAGES.analytics') : ''}<label class="small"><input type="checkbox" ${this.allShops ? 'checked' : ''} onchange="PAGES.analytics.allShops=this.checked;route()"> усі магазини</label></div><div id="ab"></div>`;
    const shop = this.allShops ? null : S.shop;
    if (this.sub === 'restock') return this.restock($('#ab', el), shop);
    const r = await q(sb.rpc('report', { p_from: this.from, p_to: this.to, p_shop: shop }));
    this._r = r;
    const gross = r.revenue - r.cost, net = gross - r.writeoff_cost - r.expenses;
    const bars = (list, lk, vk, fmt = money, lbl = x => x) => { const mx = Math.max(...list.map(x => +x[vk]), 1); return `<div class="bars">${list.map(x => `<div class="b"><span class="lbl" title="${esc(lbl(x[lk]))}">${esc(lbl(x[lk]))}</span><span class="bar" style="width:${Math.max(2, 60 * x[vk] / mx)}%"></span><span>${fmt(x[vk])}</span></div>`).join('') || '<span class="muted">—</span>'}</div>`; };
    $('#ab', el).innerHTML = `<div class="grid g4">
      <div class="card kpi"><div class="v">${money(r.revenue)}</div><div class="l">Виручка</div></div>
      <div class="card kpi"><div class="v">${r.checks}</div><div class="l">Чеків</div></div>
      <div class="card kpi"><div class="v">${money(r.avg_check)}</div><div class="l">Середній чек</div></div>
      <div class="card kpi"><div class="v">${money(gross)}</div><div class="l">Валовий прибуток (${r.revenue ? Math.round(100 * gross / r.revenue) : 0}%)</div></div>
      <div class="card kpi"><div class="v">${money(r.writeoff_cost)}</div><div class="l">Списання (${r.cost ? Math.round(100 * r.writeoff_cost / (r.cost + r.writeoff_cost)) : 0}% від собів.)</div></div>
      <div class="card kpi"><div class="v">${money(r.expenses)}</div><div class="l">Витрати</div></div>
      <div class="card kpi"><div class="v" style="color:${net < 0 ? 'var(--err)' : 'inherit'}">${money(net)}</div><div class="l">Чистий результат</div></div>
      <div class="card kpi"><div class="v">${money(r.discounts)}</div><div class="l">Знижки + бонуси</div></div></div>
      <div class="grid g2" style="margin-top:12px">
        <div class="card"><h3>Виручка по днях</h3>${bars(r.by_day, 'd', 'revenue', money, dd)}</div>
        <div class="card"><h3>Топ товарів</h3><div class="tw"><table><tr><th>Товар</th><th class="num">К-сть</th><th class="num">Виручка</th><th class="num">Прибуток</th></tr>${r.top_products.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${qtyf(p.qty)}</td><td class="num">${money(p.revenue)}</td><td class="num">${money(p.profit)}</td></tr>`).join('')}</table></div></div>
        <div class="card"><h3>Магазини</h3>${bars(r.by_shop, 'name', 'revenue')}</div>
        <div class="card"><h3>Канали продажів</h3>${bars(r.by_channel, 'channel', 'revenue', money, c => CHANNEL[c] || c)}</div>
        <div class="card"><h3>Способи оплати</h3>${bars(r.by_method, 'payment_method', 'revenue', money, c => PAY[c] || c)}</div>
        <div class="card"><h3>Продавці</h3>${bars(r.by_seller, 'seller', 'revenue')}</div>
        <div class="card"><h3>Причини списань</h3>${bars(r.writeoff_reasons, 'reason', 'cost')}</div>
        <div class="card"><h3>Витрати за категоріями</h3>${bars(r.expense_cats, 'cat', 'amount')}</div>
      </div>
      <div class="row" style="margin-top:12px"><button onclick="PAGES.analytics.copyTg()">📋 Звіт для Telegram</button><button onclick="PAGES.analytics.csv()">⬇ CSV по днях</button></div>`;
  },
  copyTg() {
    const r = this._r; const gross = r.revenue - r.cost;
    copy(`📊 Звіт ${dd(this.from)}–${dd(this.to)}${this.allShops ? '' : ' · ' + shopName(S.shop)}\n💰 Виручка: ${money(r.revenue)}\n🧾 Чеків: ${r.checks}, середній ${money(r.avg_check)}\n📈 Валовий прибуток: ${money(gross)}\n🥀 Списання: ${money(r.writeoff_cost)}\n💸 Витрати: ${money(r.expenses)}\n✅ Чистий: ${money(gross - r.writeoff_cost - r.expenses)}\n\n🔝 Топ:\n${r.top_products.slice(0, 5).map((p, i) => `${i + 1}. ${p.name} — ${money(p.revenue)}`).join('\n')}`);
  },
  csv() { downloadCSV(`zvit-${this.from}-${this.to}.csv`, [['Дата', 'Виручка', 'Прибуток', 'Чеків'], ...this._r.by_day.map(d => [d.d, d.revenue, d.profit, d.checks])]); },
  async restock(box, shop) {
    const rows = await q(sb.rpc('restock', { p_days: this.days, p_cover_days: this.cover, p_shop: shop }));
    this._rs = rows;
    box.innerHTML = `<div class="card"><div class="row"><label class="f">Аналізувати днів<input type="number" value="${this.days}" onchange="PAGES.analytics.days=num(this.value)||14;route()"></label><label class="f">Запас на днів<input type="number" value="${this.cover}" onchange="PAGES.analytics.cover=num(this.value)||7;route()"></label></div>
      <p class="small muted">«Витрата» = продажі + квіти, що пішли в букети. Якщо списання &gt; 30% — краще не збільшувати закупівлю, навіть якщо закінчується.</p></div>
      <div class="card tw" style="margin-top:10px"><table><tr><th>Товар</th><th class="num">Залишок</th><th class="num">Витрата</th><th class="num">Списано</th><th class="num">% списань</th><th class="num">На день</th><th class="num">Вистачить днів</th><th class="num">Докупити</th></tr>
      ${rows.map(r => `<tr><td>${esc(r.name)}</td><td class="num">${qtyf(r.stock)}</td><td class="num">${qtyf(r.used)}</td><td class="num">${qtyf(r.written_off)}</td><td class="num">${+r.writeoff_pct > 30 ? `<span class="tag e">${r.writeoff_pct}%</span>` : r.writeoff_pct + '%'}</td><td class="num">${qtyf(r.per_day)}</td><td class="num">${r.days_left ?? '—'}</td><td class="num"><b>${+r.suggest ? '+' + qtyf(r.suggest) : ''}</b></td></tr>`).join('')}</table></div>
      <div class="row" style="margin-top:10px"><button onclick="PAGES.analytics.copyOrder()">📋 Список закупівлі для постачальника</button></div>`;
  },
  copyOrder() { copy('Замовлення:\n' + this._rs.filter(r => +r.suggest > 0 && +r.writeoff_pct <= 30).map(r => `${r.name} — ${qtyf(r.suggest)}`).join('\n')); },
};

/* ===== Імпорт з Flora24 / Excel / CSV ===== */
PAGES.import = {
  TYPES: {
    products: { t: 'Товари', f: { name: ['назва', 'название', 'наименование', 'товар', 'name'], sku: ['артикул', 'код', 'sku'], category: ['категорія', 'категория', 'группа', 'група', 'category'], unit: ['од', 'ед', 'unit'], cost_price: ['собівартість', 'себестоимость', 'закуп', 'закупка', 'cost'], sale_price: ['ціна', 'цена', 'продаж', 'price'], barcode: ['штрих', 'barcode'] } },
    clients: { t: 'Клієнти', f: { name: ['ім', 'имя', 'клієнт', 'клиент', 'піб', 'фио', 'name'], phone: ['телефон', 'phone', 'тел'], email: ['email', 'пошта', 'почта'], instagram: ['instagram', 'інстаграм', 'инстаграм'], birthday: ['народж', 'рожд', 'birthday', 'др'], bonus_balance: ['бонус'], discount_pct: ['знижк', 'скидк'], notes: ['коментар', 'комментарий', 'нотатк', 'примеч'] } },
    stock: { t: 'Залишки (в поточний магазин)', f: { name: ['назва', 'название', 'наименование', 'товар', 'name'], sku: ['артикул', 'код', 'sku'], qty: ['залишок', 'остаток', 'кількість', 'количество', 'qty'], cost_price: ['собівартість', 'себестоимость', 'закуп', 'cost'], sale_price: ['ціна', 'цена', 'price'] } },
  },
  async render(el) {
    el.innerHTML = `<h1>Імпорт даних</h1><div class="card"><p>Зробіть вивантаження з Flora24 (Excel або CSV) — товари, клієнти, залишки — і завантажте сюди. Колонки підберуться автоматично, перевірте відповідність.</p>
      <div class="form"><label class="f">Що імпортуємо<select id="it">${Object.entries(this.TYPES).map(([k, v]) => `<option value="${k}">${v.t}</option>`).join('')}</select></label>
      <label class="f">Файл (.xlsx, .xls, .csv)<input type="file" id="if" accept=".csv,.xlsx,.xls,.txt"></label></div><div id="im" style="margin-top:12px"></div></div>`;
    $('#if').onchange = e => this.read(e.target.files[0]);
    $('#it').onchange = () => this.rows && this.mapping();
  },
  async read(file) {
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) {
      if (!window.XLSX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
      this.rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, dateNF: 'yyyy-mm-dd' });
    } else {
      this.rows = parseCSV(await file.text());
    }
    this.rows = this.rows.filter(r => r.some(c => String(c ?? '').trim()));
    let hi = this.rows.findIndex(r => r.filter(c => String(c ?? '').trim()).length >= 2); if (hi < 0) hi = 0;
    this.head = this.rows[hi].map(c => String(c ?? '').trim()); this.rows = this.rows.slice(hi + 1);
    this.mapping();
  },
  mapping() {
    const type = this.TYPES[$('#it').value];
    const guess = keys => this.head.findIndex(h => keys.some(k => h.toLowerCase().includes(k)));
    $('#im').innerHTML = `<p>Рядків: <b>${this.rows.length}</b></p><div class="form">${Object.entries(type.f).map(([k, keys]) => `<label class="f">${k}<select data-k="${k}"><option value="-1">— не імпортувати —</option>${this.head.map((h, i) => `<option value="${i}" ${guess(keys) === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div>
      <div class="tw" style="margin-top:10px;max-height:240px;overflow:auto"><table><tr>${this.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${this.rows.slice(0, 8).map(r => `<tr>${this.head.map((_, i) => `<td class="small">${esc(r[i])}</td>`).join('')}</tr>`).join('')}</table></div>
      <button class="p" style="margin-top:10px" id="igo">Імпортувати</button><div id="ilog" class="small" style="margin-top:8px"></div>`;
    $('#igo').onclick = e => { e.target.disabled = true; this.run($('#it').value).finally(() => e.target.disabled = false); };
  },
  async run(type) {
    const map = Object.fromEntries($$('#im [data-k]').map(s => [s.dataset.k, +s.value]));
    const get = (r, k) => map[k] >= 0 ? String(r[map[k]] ?? '').trim() : '';
    const log = t => $('#ilog').innerHTML += esc(t) + '<br>';
    if (type === 'clients') {
      const seen = new Set(); const list = [];
      this.rows.forEach(r => { const phone = PAGES.clients.normPhone(get(r, 'phone')); if (phone.length < 11 || seen.has(phone)) return; seen.add(phone);
        const b = get(r, 'birthday'); const bd = /^\d{4}-\d{2}-\d{2}/.test(b) ? b.slice(0, 10) : (b.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/) ? b.replace(/^(\d{1,2})[./](\d{1,2})[./](\d{4}).*/, (_, d, m, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`) : null);
        list.push({ phone, name: get(r, 'name') || null, email: get(r, 'email') || null, instagram: get(r, 'instagram') || null, birthday: bd, bonus_balance: num(get(r, 'bonus_balance')), discount_pct: num(get(r, 'discount_pct')), notes: get(r, 'notes') || null, source: 'import' }); });
      for (let i = 0; i < list.length; i += 500) { await q(sb.from('clients').upsert(list.slice(i, i + 500), { onConflict: 'phone' })); log(`Клієнти: ${Math.min(i + 500, list.length)} / ${list.length}`); }
      return toast('Клієнтів імпортовано: ' + list.length);
    }
    // товари (і для залишків)
    await App.reloadProducts();
    const catByName = Object.fromEntries(S.cats.map(c => [c.name.toLowerCase(), c.id]));
    const findP = r => { const sku = get(r, 'sku'), n = get(r, 'name').toLowerCase(); return (sku && S.products.find(p => p.sku === sku)) || S.products.find(p => p.name.toLowerCase() === n); };
    let created = 0, updated = 0; const inv = [];
    for (const r of this.rows) {
      const name = get(r, 'name'); if (!name) continue;
      let catId = null; const cn = get(r, 'category');
      if (cn) { catId = catByName[cn.toLowerCase()]; if (!catId) { const c = await q(sb.from('categories').insert({ name: cn, kind: guessKind(cn) }).select().single()); catByName[cn.toLowerCase()] = catId = c.id; S.cats.push(c); } }
      const patch = {}; if (get(r, 'cost_price')) patch.cost_price = num(get(r, 'cost_price')); if (get(r, 'sale_price')) patch.sale_price = num(get(r, 'sale_price'));
      if (get(r, 'unit')) patch.unit = get(r, 'unit'); if (get(r, 'barcode')) patch.barcode = get(r, 'barcode'); if (catId) patch.category_id = catId;
      let p = findP(r);
      if (p) { if (Object.keys(patch).length) { await q(sb.from('products').update(patch).eq('id', p.id)); updated++; } }
      else { p = await q(sb.from('products').insert({ name, sku: get(r, 'sku') || null, kind: guessKind(cn || name), ...patch }).select().single()); S.products.push(p); created++; }
      if (type === 'stock' && get(r, 'qty') !== '') inv.push({ product_id: p.id, actual_qty: num(get(r, 'qty')) });
      if ((created + updated) % 50 === 0) log(`Товари: створено ${created}, оновлено ${updated}…`);
    }
    log(`Товари: створено ${created}, оновлено ${updated}`);
    if (type === 'stock' && inv.length) { await q(sb.rpc('apply_inventory', { p: { shop_id: S.shop, note: 'Імпорт залишків', items: inv } })); log(`Залишки встановлено для ${inv.length} позицій у «${shopName(S.shop)}»`); }
    await App.reloadProducts(); toast('Імпорт завершено');
  },
};
function guessKind(s) {
  s = (s || '').toLowerCase();
  if (/упак|плівк|папір|бумаг|стрічк|лент|коробк/.test(s)) return 'packaging';
  if (/вазон|горщ|горш/.test(s)) return 'pot';
  if (/доставк|послуг|услуг|збірк|сборк/.test(s)) return 'service';
  if (/декор|іграшк|игрушк|свічк|свеч|листівк|открытк/.test(s)) return 'decor';
  if (/цукерк|конфет|подар|шар/.test(s)) return 'gift';
  return 'flower';
}
function parseCSV(text) {
  const first = text.split('\n')[0]; const d = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : (first.includes('\t') ? '\t' : ',');
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c; }
    else if (c === '"') inQ = true;
    else if (c === d) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
