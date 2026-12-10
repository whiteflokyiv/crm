/* ===== Клієнти і маркетинг ===== */
'use strict';
PAGES.clients = {
  search: '',
  normPhone(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (d.length === 10 && d.startsWith('0')) d = '38' + d;
    if (d.length === 9) d = '380' + d;
    return d ? '+' + d : '';
  },
  async render(el, id) {
    el.innerHTML = `<div class="page-head"><h1>Клієнти</h1><button onclick="PAGES.clients.export()">${ic('download', 'sm')} CSV</button><button class="p" onclick="PAGES.clients.edit()">${ic('user-plus', 'sm')} Клієнт</button></div>
      <input style="width:100%" type="search" placeholder="Пошук: ім'я, телефон, instagram…" value="${esc(this.search)}" oninput="clearTimeout(this._t);this._t=setTimeout(()=>{PAGES.clients.search=this.value;PAGES.clients.list()},300)">
      <div id="cl" style="margin-top:10px"></div>`;
    await this.list();
    if (id) this.open(id);
  },
  async list() {
    let r = sb.from('clients').select('*').order('created_at', { ascending: false }).limit(300);
    const s = this.search.trim().replace(/[,()]/g, ' ');
    if (s) { const d = s.replace(/\D/g, ''); r = r.or(d.length >= 4 ? `phone.ilike.%${d}%` : `name.ilike.%${s}%,instagram.ilike.%${s}%`); }
    const rows = await q(r);
    $('#cl').innerHTML = `<div class="card tw"><table><tr><th>Ім'я</th><th>Телефон</th><th>Instagram</th><th class="num">Бонуси</th><th>Знижка</th><th>Джерело</th></tr>
      ${rows.map(c => `<tr class="click" onclick="PAGES.clients.open('${c.id}')"><td>${esc(c.name || '—')}${(c.tags || []).map(t => ` <span class="tag g">${esc(t)}</span>`).join('')}</td><td>${esc(c.phone)}</td><td>${esc(c.instagram || '')}</td><td class="num">${money(c.bonus_balance)}</td><td>${+c.discount_pct ? c.discount_pct + '%' : ''}</td><td class="small">${esc(c.source === 'flora24' ? 'Flora24' : CHANNEL[c.source] || c.source || '')}</td></tr>`).join('')}</table></div>${rows.length ? '' : `<div class="empty">${ic('users')}Нікого не знайдено</div>`}`;
  },
  async open(id) {
    const [c, sales, orders, dates, bl] = await Promise.all([
      q(sb.from('clients').select('*').eq('id', id).single()),
      q(sb.from('sales').select('*').eq('client_id', id).order('created_at', { ascending: false }).limit(50)),
      q(sb.from('orders').select('*').eq('client_id', id).order('created_at', { ascending: false }).limit(50)),
      q(sb.from('client_dates').select('*').eq('client_id', id).order('date')),
      q(sb.from('bonus_log').select('*').eq('client_id', id).order('created_at', { ascending: false }).limit(30)),
    ]);
    const spent = sales.filter(s => s.status === 'completed').reduce((a, s) => a + +s.total, 0);
    const m = modal(c.name || c.phone, `
      <div class="grid g4"><div class="card kpi"><div class="v">${money(spent)}</div><div class="l">Витратив</div></div><div class="card kpi"><div class="v">${sales.length}</div><div class="l">Покупок</div></div>
        <div class="card kpi"><div class="v">${money(c.bonus_balance)}</div><div class="l">Бонуси</div></div><div class="card kpi"><div class="v">${+c.discount_pct || 0}%</div><div class="l">Знижка</div></div></div>
      <p><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a> ${c.instagram ? `· <a target="_blank" href="https://instagram.com/${esc(c.instagram.replace('@', ''))}">${esc(c.instagram)}</a>` : ''} ${c.birthday ? '· ' + ic('cake', 'sm') + ' ' + dd(c.birthday) : ''}</p>
      ${c.notes ? `<p class="muted">${esc(c.notes)}</p>` : ''}
      <div class="row"><button onclick="PAGES.clients.edit('${id}')">${ic('pencil', 'sm')} Редагувати</button><button onclick="PAGES.clients.bonus('${id}')">${ic('gift', 'sm')} Бонуси</button><button onclick="PAGES.clients.addDate('${id}')">${ic('calendar-days', 'sm')} Важлива дата</button></div>
      <h3>Важливі дати</h3>${dates.map(d => `<div class="row"><span class="sp">${esc(d.title)} — ${dd(d.date)} ${d.note ? `<span class="muted small">${esc(d.note)}</span>` : ''}</span><button class="s i d" aria-label="Видалити" onclick="PAGES.clients.delDate('${d.id}','${id}')">${ic('x', 'sm')}</button></div>`).join('') || '<div class="muted small">Немає — додайте, щоб нагадувати клієнту про свята</div>'}
      <h3>Замовлення</h3>${orders.map(o => `<div class="row"><a href="#/orders/${o.id}" class="sp">№${o.number}, ${dd(o.due_date)}${o.recipient_name ? ', ' + esc(o.recipient_name) : ''}</a><span>${money(o.total)}</span><span class="tag ${OSTATUS_TAG[o.status]}">${OSTATUS[o.status]}</span></div>`).join('') || '<div class="muted small">—</div>'}
      <h3>Покупки</h3>${sales.map(s => `<div class="row"><span class="sp">№${s.number}, ${dt(s.created_at)}, ${PAY[s.payment_method] || s.payment_method}</span><span>${money(s.total)}</span>${s.status === 'refunded' ? '<span class="tag e">повернення</span>' : ''}</div>`).join('') || '<div class="muted small">—</div>'}
      <h3>Бонуси</h3>${bl.map(b => `<div class="row small"><span class="sp">${dt(b.created_at)}, ${esc(b.reason || '')}</span><span>${+b.amount > 0 ? '+' : ''}${money(b.amount)}</span></div>`).join('') || '<div class="muted small">—</div>'}`, { wide: true });
    m.el.closest('.mb').dataset.client = id;
  },
  edit(id) {
    (id ? q(sb.from('clients').select('*').eq('id', id).single()) : Promise.resolve({})).then(c => {
      const m = modal(id ? 'Клієнт' : 'Новий клієнт', `<form class="form" id="cf">
        <label class="f">Ім'я<input name="name" value="${esc(c.name || '')}"></label>
        <label class="f">Телефон<input name="phone" value="${esc(c.phone || '')}"></label>
        <label class="f">Instagram<input name="instagram" value="${esc(c.instagram || '')}"></label>
        <label class="f">Email<input name="email" value="${esc(c.email || '')}"></label>
        <label class="f">День народження<input type="date" name="birthday" value="${esc(c.birthday || '')}"></label>
        <label class="f">Персональна знижка, %<input type="number" name="discount_pct" value="${c.discount_pct || 0}"></label>
        <label class="f">Теги (через кому)<input name="tags" value="${esc((c.tags || []).join(', '))}"></label>
        <label class="f">Джерело<select name="source">${optKV({ '': '—', ...CHANNEL }, c.source || '')}</select></label>
        <label class="f"><span><input type="checkbox" name="sms_opt_out" ${c.sms_opt_out ? 'checked' : ''}> Не надсилати розсилки</span></label>
      </form><label class="f" style="margin-top:8px">Нотатки<textarea id="cn">${esc(c.notes || '')}</textarea></label>
      <div class="row" style="margin-top:10px"><button class="p" id="csv">Зберегти</button></div>`);
      $('#csv', m.el).onclick = async () => {
        const f = formData($('#cf', m.el));
        f.phone = this.normPhone(f.phone) || null; f.notes = $('#cn', m.el).value; f.discount_pct = num(f.discount_pct);
        f.tags = f.tags ? f.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
        f.birthday = f.birthday || null; f.source = f.source || null;
        if (id) await q(sb.from('clients').update(f).eq('id', id)); else await q(sb.from('clients').insert(f));
        m.close(); $$('.mb').forEach(x => x.remove()); toast('Збережено'); if (location.hash.startsWith('#/clients')) this.list();
      };
    });
  },
  async bonus(id) {
    const f = await promptBox('Бонуси клієнта', [['amount', 'Сума: + нарахувати, − списати', '', 'number'], ['reason', 'Причина', 'Ручне коригування']], 'Застосувати');
    if (!f || !num(f.amount)) return;
    const c = await q(sb.from('clients').select('bonus_balance').eq('id', id).single());
    await q(sb.from('clients').update({ bonus_balance: r2(+c.bonus_balance + num(f.amount)) }).eq('id', id));
    await q(sb.from('bonus_log').insert({ client_id: id, amount: num(f.amount), reason: f.reason || '' }));
    $$('.mb').forEach(x => x.remove()); this.open(id);
  },
  addDate(id) {
    const m = modal('Важлива дата', `<div class="form"><label class="f">Що<input id="dt" placeholder="ДР дружини, річниця…"></label><label class="f">Дата<input id="dd" type="date"></label><label class="f">Нотатка<input id="dn"></label></div><button class="p" style="margin-top:8px" id="ds">Додати</button>`);
    $('#ds', m.el).onclick = async () => { if (!$('#dd', m.el).value) return; await q(sb.from('client_dates').insert({ client_id: id, title: $('#dt', m.el).value || 'Дата', date: $('#dd', m.el).value, note: $('#dn', m.el).value })); $$('.mb').forEach(x => x.remove()); this.open(id); };
  },
  async delDate(did, id) { await q(sb.from('client_dates').delete().eq('id', did)); $$('.mb').forEach(x => x.remove()); this.open(id); },
  async export() {
    const rows = await qAll(() => sb.from('clients').select('*').order('name'));
    downloadCSV(`kliienty-${localDate()}.csv`, [['Ім\'я', 'Телефон', 'Instagram', 'Email', 'ДН', 'Бонуси', 'Знижка %', 'Теги'], ...rows.map(c => [c.name, c.phone, c.instagram, c.email, c.birthday, c.bonus_balance, c.discount_pct, (c.tags || []).join(',')])]);
  },
};

PAGES.marketing = {
  tab: 'segments',
  async render(el) {
    const tabs = { segments: 'Сегменти і розсилки', promo: 'Промокоди', loyalty: 'Лояльність' };
    el.innerHTML = `<h1>Маркетинг</h1><div class="tabs">${Object.entries(tabs).map(([k, v]) => `<button class="${this.tab === k ? 'on' : ''}" onclick="PAGES.marketing.tab='${k}';route()">${v}</button>`).join('')}</div><div id="mk"></div>`;
    await this[this.tab]($('#mk', el));
  },
  async segments(box) {
    const camps = await q(sb.from('campaigns').select('*').order('created_at', { ascending: false }).limit(20));
    box.innerHTML = `<div class="card"><h3>Хто отримає</h3><div class="form">
      <label class="f">Сегмент<select id="sg">${optKV({ all: 'Усі клієнти', bday: 'ДН у найближчі N днів', dates: 'Важлива дата у найближчі N днів', sleep: 'Не купували N днів', vip: 'Витратили більше ₴', bonus: 'Мають бонуси', tag: 'З тегом' }, 'dates')}</select></label>
      <label class="f">N / сума / тег<input id="sv" value="7"></label></div>
      <button style="margin-top:8px" id="sgo">Показати</button><div id="sr" style="margin-top:10px"></div></div>
      <div class="card" style="margin-top:12px"><h3>Історія розсилок</h3>${camps.map(c => `<div class="row small"><span class="sp">${dt(c.created_at)}, ${esc(c.name)}</span><span>${c.recipients} отр.</span><span class="tag g">${esc(c.status)}</span></div>`).join('') || '<div class="muted small">—</div>'}</div>`;
    $('#sgo').onclick = () => this.runSegment();
  },
  async runSegment() {
    const type = $('#sg').value, v = $('#sv').value.trim(), t = localDate();
    let clients = await qAll(() => sb.from('clients').select('*').eq('sms_opt_out', false).order('created_at'));
    let extra = {};
    if (type === 'bday') { const end = addDays(t, num(v) || 7); clients = clients.filter(c => c.birthday && nextOccurrence(c.birthday) <= end); }
    if (type === 'dates') {
      const end = addDays(t, num(v) || 7); const ds = await q(sb.from('client_dates').select('*'));
      ds.filter(d => nextOccurrence(d.date) <= end).forEach(d => { extra[d.client_id] = `${d.title} ${dd(nextOccurrence(d.date))}`; });
      clients = clients.filter(c => extra[c.id]);
    }
    if (type === 'sleep' || type === 'vip') {
      const agg = await q(sb.rpc('client_totals'));   // { client_id: { sum, last, n } } — рахує сервер по всіх продажах
      if (type === 'sleep') { const lim = addDays(t, -(num(v) || 60)); clients = clients.filter(c => agg[c.id] && localDate(new Date(agg[c.id].last)) < lim); clients.forEach(c => extra[c.id] = 'остання покупка ' + dd(localDate(new Date(agg[c.id].last)))); }
      else { clients = clients.filter(c => agg[c.id] && agg[c.id].sum >= num(v)); clients.forEach(c => extra[c.id] = money(agg[c.id].sum)); }
    }
    if (type === 'bonus') clients = clients.filter(c => +c.bonus_balance > 0);
    if (type === 'tag') clients = clients.filter(c => (c.tags || []).includes(v));
    this._list = clients;
    $('#sr').innerHTML = `<b>${clients.length}</b> клієнтів
      <div class="tw" style="max-height:300px;overflow:auto;margin-top:6px"><table>${clients.slice(0, 300).map(c => `<tr><td>${esc(c.name || '')}</td><td>${esc(c.phone || '')}</td><td>${esc(c.instagram || '')}</td><td class="small muted">${esc(extra[c.id] || '')}</td></tr>`).join('')}</table></div>
      <div class="row" style="margin-top:8px"><button onclick="downloadCSV('segment.csv',[['Ім\\'я','Телефон','Instagram'],...PAGES.marketing._list.map(c=>[c.name,c.phone,c.instagram])])">${ic('download', 'sm')} CSV</button></div>
      <h3>SMS-розсилка (TurboSMS)</h3><textarea id="smt" placeholder="Текст. {name} — ім'я клієнта, {bonus} — бонуси">{name}, у нас для вас 🌷 …</textarea>
      <div class="row"><span class="small muted sp" id="smc"></span><button class="p" id="sms">${ic('send', 'sm')} Надіслати ${clients.filter(c => c.phone).length} SMS</button></div>`;
    $('#smt').oninput = e => $('#smc').textContent = `${e.target.value.length} символів`;
    $('#sms').onclick = () => this.sendSms($('#sg').selectedOptions[0].text);
  },
  async sendSms(segName) {
    const text = $('#smt').value.trim(); const list = this._list.filter(c => c.phone);
    if (!text || !list.length) return;
    if (!(await confirmBox(`Надіслати SMS ${list.length} клієнтам?`))) return;
    const messages = list.map(c => ({ phone: c.phone.replace('+', ''), text: text.replace(/\{name\}/g, c.name || '').replace(/\{bonus\}/g, r2(c.bonus_balance)) }));
    const { data, error } = await sb.functions.invoke('turbosms', { body: { messages } });
    const status = error ? 'error' : 'sent';
    await q(sb.from('campaigns').insert({ name: segName, text, recipients: list.length, status, created_by: S.user.id }));
    if (error) toast('Помилка: ' + error.message + ' (перевірте функцію turbosms)', 'err'); else toast(`Надіслано: ${data?.sent ?? list.length}`);
  },
  async promo(box) {
    const rows = await q(sb.from('promo_codes').select('*').order('code'));
    box.innerHTML = `<div class="card"><table><tr><th>Код</th><th>Знижка</th><th>До</th><th>Використано</th><th>Активний</th><th></th></tr>
      ${rows.map(p => `<tr><td><b>${esc(p.code)}</b></td><td>${+p.discount_pct ? p.discount_pct + '%' : ''} ${+p.discount_amount ? money(p.discount_amount) : ''}</td><td>${dd(p.valid_until)}</td><td>${p.uses}${p.max_uses ? ' / ' + p.max_uses : ''}</td>
        <td><input type="checkbox" ${p.active ? 'checked' : ''} onchange="q(sb.from('promo_codes').update({active:this.checked}).eq('id','${p.id}'))"></td><td><button class="s i d" aria-label="Видалити" onclick="PAGES.marketing.delPromo('${p.id}')">${ic('trash-2', 'sm')}</button></td></tr>`).join('')}</table>
      <h3>Новий промокод</h3><div class="form"><label class="f">Код<input id="pc"></label><label class="f">Знижка %<input id="pp" type="number"></label><label class="f">або сума ₴<input id="pa" type="number"></label><label class="f">Діє до<input id="pu" type="date"></label><label class="f">Макс. використань<input id="pm" type="number"></label></div>
      <button class="p" style="margin-top:8px" onclick="PAGES.marketing.addPromo()">Створити</button></div>`;
  },
  async addPromo() {
    const code = $('#pc').value.trim().toUpperCase(); if (!code) return;
    await q(sb.from('promo_codes').insert({ code, discount_pct: num($('#pp').value), discount_amount: num($('#pa').value), valid_until: $('#pu').value || null, max_uses: $('#pm').value ? num($('#pm').value) : null }));
    route();
  },
  async delPromo(id) { if (await confirmBox('Видалити промокод?', { ok: 'Видалити', danger: true })) { await q(sb.from('promo_codes').delete().eq('id', id)); route(); } },
  async loyalty(box) {
    const l = S.settings.loyalty || {};
    const [{ count }, top] = await Promise.all([
      sb.from('clients').select('*', { count: 'exact', head: true }).gt('bonus_balance', 0),
      q(sb.from('clients').select('name,phone,bonus_balance').order('bonus_balance', { ascending: false }).limit(15)),
    ]);
    box.innerHTML = `<div class="grid g2"><div class="card"><h3>Правила</h3><p>Нарахування: <b>${l.accrual_pct ?? 0}%</b> від суми чеку.<br>Оплата бонусами: до <b>${l.max_pay_pct ?? 30}%</b> чеку.<br>Персональні знижки — у картці клієнта.</p>${isManager() ? '<a href="#/settings" onclick="PAGES.settings.tab=\'other\'">Змінити правила</a>' : ''}</div>
      <div class="card"><h3>Найбільше бонусів</h3><p class="small muted">Клієнтів з бонусами: ${count ?? '—'}</p>${top.map(c => `<div class="row small"><span class="sp">${esc(c.name || c.phone)}</span><b>${money(c.bonus_balance)}</b></div>`).join('')}</div></div>`;
  },
};
