/* ===== Зарплата: ставки за зміну, відсотки, місячні оклади, бонуси (лише власник і директор) =====
   Flora24 не передає, хто продавав, тому зміни відмічаються тут вручну:
   - флористи (% від букетів): ставка за зміну + % від букетів, які вони зробили: у Flora24 на продажі ставлять позначку з ім'ям
     флориста; букети без позначки можна вписати вручну на зміні;
   - адміністратори: ставка за зміну + % від замовлень, які вони прийняли (позначка з ім'ям адміністратора у Flora24);
   - директор: оклад і доплати на місяць (частка за дні періоду) + % від продажів Second Flowers;
   - бонуси за Б/У та інші доплати чи утримання вносяться вручну за період. */
const PAY_BASE = { bouquets: 'від букетів', cash: 'від прийнятих замовлень', none: 'без відсотка' };
const PAY_ROLE = { florist: 'Флорист', admin: 'Адміністратор', director: 'Директор', other: 'Інше' };

// частка місяця за дні періоду; цілий календарний місяць = рівно 1
function monthShare(from, to) {
  let s = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) { const y = +d.slice(0, 4), m = +d.slice(5, 7); s += 1 / new Date(y, m, 0).getDate(); }
  return Math.round(s * 10000) / 10000;
}

// чи стоїть на продажі позначка з ім'ям працівника (порівнюємо цілі слова, без регістру)
const markWords = l => String(l || '').toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
function hasMark(labels, staff) {
  const names = (staff.marks && staff.marks.length ? staff.marks : [staff.name]).map(n => n.toLowerCase().trim()).filter(Boolean);
  return (labels || []).some(l => { const w = markWords(l), full = String(l).toLowerCase().trim(); return names.some(n => full === n || (!n.includes(' ') && w.includes(n))); });
}

// розрахунок зарплати за період; повертає null, якщо таблиць ще немає
async function payrollCalc(from, to) {
  const [st, sh, adj, base, mk] = await Promise.all([
    sb.from('payroll_staff').select('*').order('sort').order('name'),
    sb.from('payroll_shifts').select('*').gte('day', from).lte('day', to).order('day'),
    sb.from('payroll_adjust').select('*').gte('period_from', from).lte('period_from', to).order('created_at'),
    sb.rpc('payroll_base', { p_from: from, p_to: to }),
    sb.rpc('payroll_marks', { p_from: from, p_to: to }),
  ]);
  if (st.error || sh.error) return null;
  const B = {}; (base.data || []).forEach(x => { (B[x.day] ||= {})[x.shop_id] = x; });
  const second = (base.data || []).reduce((a, x) => a + (+x.second || 0), 0);
  const share = monthShare(from, to);
  const shifts = sh.data || [], adjs = adj.data || [], marked = mk.data || [];
  const rows = (st.data || []).map(s => {
    const my = shifts.filter(x => x.staff_id === s.id);
    const n = my.length, shiftPay = n * (+s.shift_rate || 0);
    // продажі з позначкою цього працівника: флористу — зроблені букети, адміністратору — прийняті замовлення
    const mine = marked.filter(m => hasMark(m.labels, s));
    const markBq = r2(mine.reduce((a, m) => a + (+m.bouquets || 0), 0)), markSum = r2(mine.reduce((a, m) => a + (+m.total || 0), 0));
    const manualBq = my.reduce((a, x) => a + (+x.bouquets_sum || 0), 0);
    const pctBase = s.pct_base === 'bouquets' ? markBq + manualBq
      : s.pct_base === 'cash' ? markSum + my.reduce((a, x) => a + (+x.cash_sum || 0), 0) : 0;
    const pctPay = r2(pctBase * (+s.pct || 0) / 100);
    const monthlyPay = r2((+s.monthly || 0) * share);
    const extras = (s.extras || []).map(e => ({ name: e.name, amount: r2((+e.amount || 0) * share) }));
    const extrasPay = extras.reduce((a, e) => a + e.amount, 0);
    const secondPay = r2(second * (+s.second_pct || 0) / 100);
    const myAdj = adjs.filter(a => a.staff_id === s.id), adjPay = myAdj.reduce((a, x) => a + +x.amount, 0);
    const total = r2(shiftPay + pctPay + monthlyPay + extrasPay + secondPay + adjPay);
    return { s, n, shiftPay, pctBase, pctPay, marks: mine.length, markBq, markSum, manualBq, monthlyPay, extras, extrasPay, secondPay, adj: myAdj, adjPay, total };
  }).filter(x => x.s.active || x.total);
  return { rows, total: r2(rows.reduce((a, x) => a + x.total, 0)), shifts, base: B, second, share, staff: st.data || [] };
}

PAGES.payroll = {
  from: localDate().slice(0, 8) + '01', to: localDate(),
  async render(el) {
    if (!isManager()) { el.innerHTML = '<div class="empty">Зарплату бачать власник і директор</div>'; return; }
    const t = localDate(), m1 = t.slice(0, 8) + '01', mid = t.slice(0, 8) + '15';
    const mEnd = addDays(localDate(new Date(+t.slice(0, 4), +t.slice(5, 7), 1)), -1);
    const chip = (label, f, to) => `<button class="${this.from === f && this.to === to ? 'on' : ''}" onclick="PAGES.payroll.from='${f}';PAGES.payroll.to='${to}';route()">${label}</button>`;
    el.innerHTML = `<div class="page-head"><h1>Зарплата</h1><span class="sp"></span><button class="s" onclick="PAGES.payroll.staffEdit()">${ic('settings', 'sm')} Ставки</button><button class="s" onclick="PAGES.payroll.adjust()">${ic('plus', 'sm')} Бонус або утримання</button></div>
      <div class="row" style="margin-bottom:6px">${periodPicker('PAGES.payroll')}</div>
      <div class="chips wrap" style="margin-bottom:12px">${chip('1–15 число', m1, mid)}${chip('16–кінець місяця', addDays(mid, 1), mEnd)}${chip('Весь місяць', m1, mEnd)}</div><div id="pb"><div class="empty">Завантаження…</div></div>`;
    const c = await payrollCalc(this.from, this.to);
    const box = $('#pb', el); if (!box) return;
    if (!c) { box.innerHTML = '<div class="note">Таблиці зарплати ще не створені в базі. Вони з’являться після оновлення бази (README, оновлення 9).</div>'; return; }
    this._c = c;
    const detail = x => [
      x.n ? `${x.n} зм. × ${money(x.s.shift_rate)}` : '',
      x.s.pct_base !== 'none' && +x.s.pct ? `${x.s.pct}% ${PAY_BASE[x.s.pct_base]} ${money(x.pctBase)}` : '',
      x.s.pct_base === 'bouquets' ? `букети з позначкою: ${x.marks} на ${money(x.markBq)}${x.manualBq ? `, вручну ${money(x.manualBq)}` : ''}` : '',
      x.s.pct_base === 'cash' ? `прийняв замовлень з позначкою: ${x.marks} на ${money(x.markSum)}` : '',
      +x.s.monthly ? `оклад ${money(x.s.monthly)}/міс` : '',
      ...x.extras.map(e => esc(e.name)),
      +x.s.second_pct ? `${x.s.second_pct}% від Second ${money(c.second)}` : '',
      ...x.adj.map(a => `${esc(a.note || 'коригування')} ${money(a.amount)}`),
    ].filter(Boolean).join(' · ');
    const days = []; for (let d = this.to; d >= this.from; d = addDays(d, -1)) days.push(d);
    const shiftStaff = c.staff.filter(s => s.active && (+s.shift_rate || s.pct_base !== 'none') && !+s.monthly);
    box.innerHTML = `<div class="grid g4"><div class="card kpi hero"><div class="v">${money(c.total)}</div><div class="l">Зарплата за період</div></div>
        <div class="card kpi"><div class="v">${c.shifts.length}</div><div class="l">Змін відмічено</div></div></div>
      <div class="card" style="margin-top:12px"><div class="tw"><table><tr><th>Працівник</th><th class="num">Ставки</th><th class="num">Відсоток</th><th class="num">Оклад і доплати</th><th class="num">Second</th><th class="num">Бонуси</th><th class="num">Разом</th></tr>
        ${c.rows.map(x => `<tr><td><b>${esc(x.s.name)}</b> <span class="small muted">${PAY_ROLE[x.s.role] || ''}</span><div class="small muted">${detail(x)}</div></td><td class="num">${x.shiftPay ? money(x.shiftPay) : '—'}</td><td class="num">${x.pctPay ? money(x.pctPay) : '—'}</td><td class="num">${x.monthlyPay + x.extrasPay ? money(x.monthlyPay + x.extrasPay) : '—'}</td><td class="num">${x.secondPay ? money(x.secondPay) : '—'}</td><td class="num">${x.adjPay ? money(x.adjPay) : '—'}</td><td class="num"><b>${money(x.total)}</b></td></tr>`).join('')}
        <tr><td><b>Разом</b></td><td colspan="5"></td><td class="num"><b>${money(c.total)}</b></td></tr></table></div>
        <p class="small muted">Оклад і доплати директора рахуються часткою за дні періоду (за весь місяць — повна сума). «% від букетів» — від букетів, на яких у Flora24 стоїть позначка з ім'ям флориста (як пишеться ім'я — у «Ставках»). «% від прийнятих замовлень» — від замовлень з позначкою імені адміністратора. Бонуси за Б/У додаються кнопкою «Бонус або утримання».</p></div>
      <div class="card" style="margin-top:12px"><h3>Зміни по днях</h3><p class="small muted">Натисніть на день, щоб відмітити, хто працював, і вписати суму букетів.</p>
        <div class="tw"><table><tr><th>День</th><th>На зміні</th><th class="num">Каса без Second</th><th class="num">Букети</th></tr>
        ${days.map(d => { const my = c.shifts.filter(x => x.day === d); const cash = Object.values(c.base[d] || {}).reduce((a, x) => a + (+x.cash || 0), 0); const bq = my.reduce((a, x) => a + (+x.bouquets_sum || 0), 0);
          return `<tr style="cursor:pointer" onclick="PAGES.payroll.day('${d}')"><td>${dd(d)}</td><td>${my.length ? my.map(x => esc(c.staff.find(s => s.id === x.staff_id)?.name || '?')).join(', ') : `<span class="muted">${shiftStaff.length ? 'не відмічено' : '—'}</span>`}</td><td class="num">${cash ? money(cash) : '—'}</td><td class="num">${bq ? money(bq) : '—'}</td></tr>`; }).join('')}</table></div></div>`;
  },
  // відмітка змін за один день
  day(d) {
    const c = this._c; if (!c) return;
    const staff = c.staff.filter(s => s.active && !+s.monthly);
    const my = c.shifts.filter(x => x.day === d);
    const shops = S.shops.length > 1 ? S.shops : null;
    const bqDay = Object.values(c.base[d] || {}).reduce((a, x) => a + (+x.bouquets || 0), 0);
    const m = modal('Зміна ' + dd(d), `
      ${staff.map(s => { const x = my.find(y => y.staff_id === s.id); return `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)" data-sid="${s.id}">
        <label style="flex:1"><input type="checkbox" data-on ${x ? 'checked' : ''}> <b>${esc(s.name)}</b> <span class="small muted">${money(s.shift_rate)}${+s.pct && s.pct_base !== 'none' ? ` + ${s.pct}% ${PAY_BASE[s.pct_base]}` : ''}</span></label>
        ${shops ? `<select data-shop>${shops.map(o => `<option value="${o.id}" ${(x?.shop_id || S.shop) === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>` : ''}
        ${s.pct_base === 'bouquets' ? `<input type="number" data-bq placeholder="Без позначки, ₴" title="Букети цього флориста, на яких у Flora24 немає позначки з ім'ям" style="width:130px" value="${x?.bouquets_sum ?? ''}">` : ''}
        ${s.pct_base === 'cash' ? `<input type="number" data-cash placeholder="Без позначки, ₴" style="width:130px" value="${x?.cash_sum ?? ''}" title="Замовлення цього адміністратора, на яких у Flora24 немає позначки з ім'ям">` : ''}</div>`; }).join('') || '<div class="muted">Немає працівників зі ставкою за зміну. Додайте їх у «Ставки».</div>'}
      ${staff.some(s => s.pct_base === 'bouquets') ? `<p class="small muted" style="margin:10px 0 0">Букети за день у продажах: ${money(bqDay)}. Відсоток флориста й адміністратора рахується з продажів, де стоїть позначка з його ім'ям; поле «Без позначки» — лише для букетів чи замовлень, які забули позначити.</p>` : ''}
      <div class="row" style="margin-top:14px"><span class="sp"></span><button class="p" data-save>Зберегти</button></div>`);
    $('[data-save]', m.el).onclick = async () => {
      const up = [], del = [];
      m.el.querySelectorAll('[data-sid]').forEach(r => {
        const sid = r.dataset.sid, on = $('[data-on]', r).checked;
        if (!on) { if (my.some(x => x.staff_id === sid)) del.push(sid); return; }
        const bq = $('[data-bq]', r), cs = $('[data-cash]', r), sp = $('[data-shop]', r);
        up.push({ day: d, staff_id: sid, shop_id: sp ? sp.value : S.shop, bouquets_sum: bq && bq.value !== '' ? num(bq.value) : null, cash_sum: cs && cs.value !== '' ? num(cs.value) : null });
      });
      if (up.length) await q(sb.from('payroll_shifts').upsert(up, { onConflict: 'day,staff_id' }));
      if (del.length) await q(sb.from('payroll_shifts').delete().eq('day', d).in('staff_id', del));
      m.close(); toast('Зміну збережено'); route();
    };
  },
  adjust() {
    const c = this._c; if (!c) return;
    const m = modal('Бонус або утримання', `<p class="small muted" style="margin-top:0">За період ${dd(this.from)} — ${dd(this.to)}. Утримання вводьте з мінусом.</p>
      <label class="f">Працівник<select id="aj-s">${c.staff.filter(s => s.active).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
      <label class="f">Сума, ₴<input id="aj-a" type="number"></label><label class="f">Опис<input id="aj-n" placeholder="Бонус за Б/У"></label>
      ${c.rows.some(x => x.adj.length) ? `<h3>Уже внесено</h3>${c.rows.flatMap(x => x.adj.map(a => `<div class="row" style="padding:3px 0"><span class="sp">${esc(x.s.name)}: ${esc(a.note || '')}</span><b>${money(a.amount)}</b><button class="s i ghost" aria-label="Видалити" onclick="PAGES.payroll.delAdj('${a.id}')">${ic('x', 'sm')}</button></div>`)).join('')}` : ''}
      <div class="row" style="margin-top:14px"><span class="sp"></span><button class="p" id="aj-ok">Додати</button></div>`);
    $('#aj-ok', m.el).onclick = async () => {
      const a = num($('#aj-a', m.el).value); if (!a) return toast('Вкажіть суму', 'err');
      await q(sb.from('payroll_adjust').insert({ period_from: this.from, period_to: this.to, staff_id: $('#aj-s', m.el).value, amount: a, note: $('#aj-n', m.el).value.trim() || null }));
      m.close(); toast('Додано'); route();
    };
  },
  async delAdj(id) {
    if (!await confirmBox('Видалити цей запис?', { ok: 'Видалити', danger: true })) return;
    await q(sb.from('payroll_adjust').delete().eq('id', id));
    $$('.mb').forEach(b => b._close && b._close()); route();
  },
  // ставки працівників
  staffEdit() {
    const c = this._c; if (!c) return;
    const row = s => `<div class="card" style="margin-bottom:8px" data-pid="${s.id || ''}">
      <div class="row"><label class="f" style="flex:2">Ім’я<input data-k="name" value="${esc(s.name || '')}"></label>
        <label class="f" style="flex:1">Роль<select data-k="role">${Object.entries(PAY_ROLE).map(([k, v]) => `<option value="${k}" ${s.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="small" style="align-self:end"><input type="checkbox" data-k="active" ${s.active !== false ? 'checked' : ''}> працює</label></div>
      <div class="row"><label class="f">За зміну, ₴<input type="number" data-k="shift_rate" value="${s.shift_rate ?? 0}"></label>
        <label class="f">Відсоток<input type="number" step="0.1" data-k="pct" value="${s.pct ?? 0}"></label>
        <label class="f">Від чого<select data-k="pct_base">${Object.entries(PAY_BASE).map(([k, v]) => `<option value="${k}" ${s.pct_base === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
      <div class="row"><label class="f">Оклад на місяць, ₴<input type="number" data-k="monthly" value="${s.monthly ?? 0}"></label>
        <label class="f">% від Second Flowers<input type="number" step="0.1" data-k="second_pct" value="${s.second_pct ?? 0}"></label></div>
      <label class="f">Як ім'я пишеться в позначках Flora24 (через кому)<input data-k="marks" value="${esc((s.marks && s.marks.length ? s.marks : [s.name || '']).join(', '))}"></label>
      <label class="f">Доплати на місяць (кожна з нового рядка: назва = сума)<textarea data-k="extras" rows="2">${(s.extras || []).map(e => `${esc(e.name)} = ${e.amount}`).join('\n')}</textarea></label></div>`;
    const m = modal('Ставки', `<div id="pe">${c.staff.map(row).join('')}</div>
      <div class="row"><button class="s" id="pe-add">${ic('plus', 'sm')} Додати працівника</button><span class="sp"></span><button class="p" id="pe-ok">Зберегти</button></div>`, { wide: true });
    $('#pe-add', m.el).onclick = () => $('#pe', m.el).insertAdjacentHTML('beforeend', row({ role: 'florist', pct_base: 'bouquets', active: true }));
    $('#pe-ok', m.el).onclick = async () => {
      const ups = [], ins = [];
      m.el.querySelectorAll('[data-pid]').forEach(r => {
        const g = k => $(`[data-k="${k}"]`, r);
        const name = g('name').value.trim(); if (!name) return;
        const extras = g('extras').value.split('\n').map(l => l.split('=')).filter(p => p.length > 1 && p[0].trim()).map(p => ({ name: p[0].trim(), amount: num(p.slice(1).join('=')) }));
        const o = { name, role: g('role').value, active: g('active').checked, shift_rate: num(g('shift_rate').value), pct: num(g('pct').value), pct_base: g('pct_base').value, monthly: num(g('monthly').value), second_pct: num(g('second_pct').value), extras,
          marks: g('marks').value.split(',').map(x => x.trim()).filter(Boolean) };
        if (r.dataset.pid) ups.push({ id: r.dataset.pid, ...o }); else ins.push(o);
      });
      for (const o of ups) { const { id, ...rest } = o; await q(sb.from('payroll_staff').update(rest).eq('id', id)); }
      if (ins.length) await q(sb.from('payroll_staff').insert(ins));
      m.close(); toast('Ставки збережено'); route();
    };
  },
};
