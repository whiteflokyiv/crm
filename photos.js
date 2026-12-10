/* ===== Фото: папки з фотографіями букетів і квітів (поруч із переписками) ===== */
'use strict';
const PH = { folders: [], rows: [], sel: new Set(), more: false, pk: { folder: '', rows: [], sel: new Set() } };
const PH_MAX = 1440, PH_THUMB = 420, PH_PAGE = 120;

// дата знімка з назви файлу Telegram: photo_12@10-12-2026_14-25-33.jpg або photo_2026-12-10_14-25-33.jpg
function photoDate(file) {
  let m = file.name.match(/(\d{2})-(\d{2})-(\d{4})_(\d{2})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]).toISOString();
  m = file.name.match(/(\d{4})-(\d{2})-(\d{2})[_ T](\d{2})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString();
  return new Date(file.lastModified || Date.now()).toISOString();
}
async function shrink(file, max, quality) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(bmp, 0, 0, w, h); bmp.close && bmp.close();
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', quality));
  return { blob, w, h };
}

PAGES.photos = {
  async render(el, id) {
    PH.sel = new Set();
    PH.folders = await q(sb.from('photo_folders').select('*, photos(count)').order('sort').order('created_at', { ascending: false }));
    if (id && PH.folders.find(f => f.id === id)) return this.inside(el, id);
    el.innerHTML = `<div class="page-head"><h1>Фото</h1>
        <label class="btn">${ic('folder-open', 'sm')} Завантажити папку з комп'ютера<input type="file" webkitdirectory multiple hidden id="phdir"></label>
        <button class="p" onclick="PAGES.photos.newFolder()">${ic('folder-plus', 'sm')} Нова папка</button></div>
      <p class="muted" style="margin-top:-6px">Фото букетів і квітів, які зручно надсилати клієнтам просто з переписки. Можна завантажити цілу папку — наприклад, вивантаження з Telegram-групи.</p>
      <div id="phprog"></div>
      <div class="folders">${PH.folders.map(f => `<div class="folder" onclick="location.hash='#/photos/${f.id}'">
          <div class="cv" ${f.cover_url ? `style="background-image:url('${esc(f.cover_url)}')"` : ''}>${f.cover_url ? '' : ic('images')}</div>
          <div class="nm"><b>${esc(f.name)}</b><span class="small muted">${f.photos?.[0]?.count ?? 0} фото${f.source === 'telegram' ? ', з Telegram' : ''}</span></div></div>`).join('')}
        <div class="folder new" onclick="PAGES.photos.newFolder()">${ic('folder-plus', 'lg')}<span>Нова папка</span></div></div>`;
    $('#phdir', el).onchange = e => this.uploadDir([...e.target.files]);
  },
  async newFolder() {
    const f = await promptBox('Нова папка', [['name', 'Назва, напр. «Троянди» або «Букети до 2000 грн»', '']], 'Створити');
    if (!f || !f.name) return;
    const row = await q(sb.from('photo_folders').insert({ name: f.name }).select().single());
    location.hash = '#/photos/' + row.id;
  },
  async inside(el, id) {
    const f = PH.folders.find(x => x.id === id); this.cur = f;
    el.innerHTML = `<div class="page-head"><a class="btn i" href="#/photos" aria-label="Усі папки">${ic('chevron-left')}</a><h1>${esc(f.name)}</h1>
        <label class="btn p">${ic('upload', 'sm')} Додати фото<input type="file" accept="image/*" multiple hidden id="phup"></label>
        <button class="i" aria-label="Перейменувати" title="Перейменувати" onclick="PAGES.photos.rename()">${ic('pencil')}</button>
        <button class="i d" aria-label="Видалити папку" title="Видалити папку" onclick="PAGES.photos.delFolder()">${ic('trash-2')}</button></div>
      <div id="phprog"></div>
      <div class="row" id="phbar" style="margin-bottom:10px;display:none"></div>
      <div class="drop" id="phdrop">Перетягніть фото сюди або натисніть «Додати фото»</div>
      <div class="ph-grid" id="phg" style="margin-top:12px"></div><div id="phmore" style="text-align:center;margin-top:12px"></div>`;
    $('#phup', el).onchange = e => this.upload([...e.target.files], id);
    const dz = $('#phdrop', el);
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
    dz.addEventListener('drop', e => this.upload([...e.dataTransfer.files], id));
    PH.rows = []; await this.load(id);
  },
  async load(id) {
    const from = PH.rows.length;
    const rows = await q(sb.from('photos').select('*').eq('folder_id', id).order('taken_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).range(from, from + PH_PAGE - 1));
    PH.rows.push(...rows); PH.more = rows.length === PH_PAGE; this.draw();
  },
  draw() {
    const g = $('#phg'); if (!g) return;
    g.innerHTML = PH.rows.map((p, i) => `<div class="ph ${PH.sel.has(p.id) ? 'sel' : ''}" data-i="${i}"><img src="${esc(p.thumb_url || p.url)}" loading="lazy" alt="${esc(p.caption || 'Фото')}">
      <span class="ck" data-ck="${p.id}">${ic('check', 'sm')}</span>${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}</div>`).join('');
    if ($('#phdrop')) $('#phdrop').style.display = PH.rows.length ? 'none' : '';
    $('#phmore').innerHTML = PH.more ? `<button onclick="PAGES.photos.load('${this.cur.id}')">Показати ще</button>` : '';
    $$('.ph', g).forEach(d => d.onclick = e => {
      const p = PH.rows[+d.dataset.i];
      if (e.target.closest('[data-ck]') || PH.sel.size) { PH.sel.has(p.id) ? PH.sel.delete(p.id) : PH.sel.add(p.id); d.classList.toggle('sel'); this.bar(); }
      else this.view(PH.rows, +d.dataset.i, true);
    });
    this.bar();
  },
  bar() {
    const b = $('#phbar'); if (!b) return; const n = PH.sel.size;
    b.style.display = n ? 'flex' : 'none';
    b.innerHTML = n ? `<b>Вибрано: ${n}</b><span class="sp"></span><button onclick="PAGES.photos.copySel()">${ic('link', 'sm')} Копіювати посилання</button><button onclick="PAGES.photos.moveSel()">${ic('folder', 'sm')} Перемістити</button><button class="d" onclick="PAGES.photos.delSel()">${ic('trash-2', 'sm')} Видалити</button><button class="ghost" onclick="PH.sel.clear();PAGES.photos.draw()">Скасувати</button>` : '';
  },
  selected() { return PH.rows.filter(p => PH.sel.has(p.id)); },
  copySel() { copy(this.selected().map(p => p.url).join('\n')); },
  async moveSel() {
    const others = PH.folders.filter(f => f.id !== this.cur.id); if (!others.length) return toast('Спочатку створіть іншу папку', 'err');
    const m = modal('Перемістити в папку', others.map(f => `<button data-f="${f.id}" style="margin:3px">${ic('folder', 'sm')} ${esc(f.name)}</button>`).join(''));
    $$('[data-f]', m.el).forEach(b => b.onclick = async () => { await q(sb.from('photos').update({ folder_id: b.dataset.f }).in('id', [...PH.sel])); m.close(); toast('Переміщено'); route(); });
  },
  async remove(list) {
    const paths = list.flatMap(p => [p.path, p.thumb_path]).filter(Boolean);
    if (paths.length) await sb.storage.from('photos').remove(paths);
    await q(sb.from('photos').delete().in('id', list.map(p => p.id)));
  },
  async delSel() {
    const list = this.selected();
    if (!(await confirmBox(`Видалити ${list.length} фото? Повернути їх не вийде.`, { ok: 'Видалити', danger: true }))) return;
    await this.remove(list); toast('Видалено'); route();
  },
  async rename() {
    const f = await promptBox('Назва папки', [['name', 'Назва', this.cur.name]]); if (!f || !f.name) return;
    await q(sb.from('photo_folders').update({ name: f.name }).eq('id', this.cur.id)); route();
  },
  async delFolder() {
    const n = this.cur.photos?.[0]?.count ?? 0;
    if (!(await confirmBox(`Видалити папку «${this.cur.name}»${n ? ` і ${n} фото в ній` : ''}? Повернути не вийде.`, { ok: 'Видалити папку', danger: true }))) return;
    const all = await qAll(() => sb.from('photos').select('id,path,thumb_path').eq('folder_id', this.cur.id).order('created_at'));
    for (let i = 0; i < all.length; i += 100) { const paths = all.slice(i, i + 100).flatMap(p => [p.path, p.thumb_path]).filter(Boolean); if (paths.length) await sb.storage.from('photos').remove(paths); }
    await q(sb.from('photo_folders').delete().eq('id', this.cur.id));
    location.hash = '#/photos';
  },

  /* ---- перегляд ---- */
  view(list, i, manage) {
    $('.viewer')?.remove();
    const v = document.createElement('div'); v.className = 'viewer';
    const show = () => {
      const p = list[i];
      v.innerHTML = `<img src="${esc(p.url)}" alt="${esc(p.caption || 'Фото')}">
        ${list.length > 1 ? `<button class="nav l" aria-label="Попереднє">${ic('chevron-left', 'lg')}</button><button class="nav r" aria-label="Наступне">${ic('chevron-right', 'lg')}</button>` : ''}
        <div class="bar">${p.caption ? `<span style="color:#fff;align-self:center;margin-right:8px">${esc(p.caption)}</span>` : ''}
          <button data-a="copy">${ic('link', 'sm')} Копіювати посилання</button><a class="btn" href="${esc(p.url)}" target="_blank" rel="noopener">${ic('external-link', 'sm')} Відкрити</a>
          ${manage ? `<button data-a="cap">${ic('pencil', 'sm')} Підпис</button><button data-a="cover">${ic('image', 'sm')} Обкладинка папки</button><button class="d" data-a="del">${ic('trash-2', 'sm')} Видалити</button>` : ''}
          <button data-a="x">${ic('x', 'sm')} Закрити</button></div>`;
      const on = (a, f) => { const b = $(`[data-a="${a}"]`, v); if (b) b.onclick = e => { e.stopPropagation(); f(); }; };
      on('x', () => v.remove()); on('copy', () => copy(p.url));
      on('cap', async () => { const f = await promptBox('Підпис до фото', [['caption', 'Напр. «51 троянда Атена, 3200 грн»', p.caption || '']]); if (!f) return; await q(sb.from('photos').update({ caption: f.caption || null }).eq('id', p.id)); p.caption = f.caption || null; show(); this.draw(); });
      on('cover', async () => { await q(sb.from('photo_folders').update({ cover_url: p.thumb_url || p.url }).eq('id', p.folder_id)); toast('Обкладинку змінено'); });
      on('del', async () => { if (!(await confirmBox('Видалити це фото?', { ok: 'Видалити', danger: true }))) return; await this.remove([p]); v.remove(); route(); });
      const nav = d => { i = (i + d + list.length) % list.length; show(); };
      if ($('.nav.l', v)) { $('.nav.l', v).onclick = e => { e.stopPropagation(); nav(-1); }; $('.nav.r', v).onclick = e => { e.stopPropagation(); nav(1); }; }
    };
    v.onclick = e => { if (e.target === v) v.remove(); };
    document.body.appendChild(v); show();
  },

  /* ---- завантаження ---- */
  async uploadDir(files) {
    files = files.filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name));
    if (!files.length) return toast('У цій папці немає фото', 'err');
    const groups = {};
    files.forEach(f => { const parts = (f.webkitRelativePath || f.name).split('/'); parts.pop(); const k = parts.join('/'); (groups[k] ||= []).push(f); });
    const keys = Object.keys(groups).sort();
    const root = keys[0].split('/')[0] || 'Фото';
    const title = k => { const p = k.split('/'); const rest = p.slice(1).filter(x => !/^(photos|files|images)$/i.test(x)); return rest.length ? rest.join(' / ') : root; };
    const names = keys.map(title);
    if (!(await confirmBox(`Знайдено ${files.length} фото. Буде ${keys.length === 1 ? `папка «${names[0]}»` : `${keys.length} папок: ${names.slice(0, 5).join(', ')}${names.length > 5 ? '…' : ''}`}. Фото, які вже завантажені раніше, пропущу. Завантажити?`, { ok: 'Завантажити' }))) return;
    for (let i = 0; i < keys.length; i++) {
      let folder = PH.folders.find(f => f.name === names[i]);
      if (!folder) { folder = await q(sb.from('photo_folders').insert({ name: names[i] }).select().single()); PH.folders.push(folder); }
      await this.upload(groups[keys[i]], folder.id, keys.length > 1 ? `${names[i]} (${i + 1}/${keys.length})` : names[i], true);
    }
    route();
  },
  async upload(files, folderId, label, silent) {
    files = files.filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name));
    if (!files.length) return;
    const prog = $('#phprog');
    const key = f => `up:${folderId}:${f.name}:${f.size}`;
    const have = new Set((await qAll(() => sb.from('photos').select('external_ref').eq('folder_id', folderId).not('external_ref', 'is', null).order('created_at'))).map(r => r.external_ref));
    const todo = files.filter(f => !have.has(key(f)));
    const skipped = files.length - todo.length; let done = 0, failed = 0, cover = null;
    const paint = () => { if (prog) prog.innerHTML = `<div class="card" style="margin-bottom:12px"><div class="row"><b class="sp">Завантаження${label ? ' — ' + esc(label) : ''}</b><span class="small muted">${done} із ${todo.length}${skipped ? `, пропущено вже завантажених: ${skipped}` : ''}${failed ? `, не вдалося: ${failed}` : ''}</span></div><div class="progress" style="margin-top:8px"><i style="width:${todo.length ? Math.round(100 * done / todo.length) : 100}%"></i></div></div>`; };
    paint();
    let idx = 0;
    const worker = async () => {
      while (idx < todo.length) {
        const f = todo[idx++];
        try {
          const base = `gallery/${folderId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          let big, th;
          try { big = await shrink(f, PH_MAX, 0.84); th = await shrink(f, PH_THUMB, 0.78); } catch { big = null; }
          let row;
          if (big) {
            const a = await sb.storage.from('photos').upload(base + '.jpg', big.blob, { contentType: 'image/jpeg' }); if (a.error) throw a.error;
            const b = await sb.storage.from('photos').upload(base + '-t.jpg', th.blob, { contentType: 'image/jpeg' }); if (b.error) throw b.error;
            const pub = p => sb.storage.from('photos').getPublicUrl(p).data.publicUrl;
            row = { url: pub(base + '.jpg'), thumb_url: pub(base + '-t.jpg'), path: base + '.jpg', thumb_path: base + '-t.jpg', w: big.w, h: big.h, bytes: big.blob.size };
          } else {   // формат, який браузер не вміє зменшити (напр. HEIC) — зберігаємо як є
            const ext = (f.name.split('.').pop() || 'jpg').toLowerCase();
            const a = await sb.storage.from('photos').upload(`${base}.${ext}`, f, { contentType: f.type || undefined }); if (a.error) throw a.error;
            const u = sb.storage.from('photos').getPublicUrl(`${base}.${ext}`).data.publicUrl;
            row = { url: u, thumb_url: u, path: `${base}.${ext}`, bytes: f.size };
          }
          const ins = await sb.from('photos').insert({ ...row, folder_id: folderId, source: 'upload', external_ref: key(f), taken_at: photoDate(f) });
          if (ins.error && !/duplicate/i.test(ins.error.message)) throw ins.error;
          cover = cover || row.thumb_url;
        } catch (e) { failed++; App.logError('Фото: ' + (e.message || e), f.name); }
        done++; paint();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (cover) await sb.from('photo_folders').update({ cover_url: cover }).eq('id', folderId).is('cover_url', null);
    if (prog) prog.innerHTML = '';
    toast(failed ? `Завантажено ${done - failed}, не вдалося ${failed}` : todo.length ? `Завантажено фото: ${todo.length}` : 'Усі ці фото вже були завантажені', failed ? 'err' : '');
    if (!silent) route();
  },

  /* ---- вибір фото в переписці ---- */
  async picker(root, { canSend, onSend }) {
    const pk = PH.pk;
    const folders = await q(sb.from('photo_folders').select('id,name').order('sort').order('created_at', { ascending: false }));
    if (!folders.length) { root.innerHTML = `<div class="empty">${ic('images')}Папок із фото ще немає.<br><a href="#/photos">Створити і завантажити фото</a></div>`; return; }
    if (!folders.find(f => f.id === pk.folder)) pk.folder = folders[0].id;
    root.innerHTML = `<select id="pkf" aria-label="Папка" style="width:100%">${opt(folders, pk.folder)}</select>
      <div class="ph-grid mini" id="pkg" style="margin-top:10px"></div><div id="pkm" style="text-align:center;margin-top:8px"></div>
      <div class="row" style="margin-top:10px;position:sticky;bottom:0;background:var(--surface);padding-top:8px"><button class="p sp" id="pks" disabled>${ic('send', 'sm')} Надіслати в чат</button><button id="pkc" disabled aria-label="Копіювати посилання" title="Копіювати посилання">${ic('link', 'sm')}</button><a class="btn i" href="#/photos/${pk.folder}" aria-label="Відкрити папку" title="Відкрити папку">${ic('folder-open', 'sm')}</a></div>`;
    const draw = () => {
      $('#pkg', root).innerHTML = pk.rows.map((p, i) => `<div class="ph ${pk.sel.has(p.id) ? 'sel' : ''}" data-i="${i}"><img src="${esc(p.thumb_url || p.url)}" loading="lazy" alt="${esc(p.caption || 'Фото')}"><span class="ck">${ic('check', 'sm')}</span>${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}</div>`).join('') || '<div class="muted small" style="grid-column:1/-1;text-align:center;padding:16px">У цій папці ще немає фото</div>';
      $('#pkm', root).innerHTML = pk.more ? '<button class="s" id="pkmore">Показати ще</button>' : '';
      if ($('#pkmore', root)) $('#pkmore', root).onclick = () => load(false);
      $$('.ph', root).forEach(d => { d.onclick = () => { const p = pk.rows[+d.dataset.i]; pk.sel.has(p.id) ? pk.sel.delete(p.id) : pk.sel.add(p.id); d.classList.toggle('sel'); btns(); }; d.ondblclick = () => this.view(pk.rows, +d.dataset.i, false); });
      btns();
    };
    const btns = () => { const n = pk.sel.size; $('#pks', root).disabled = !n || !canSend(); $('#pkc', root).disabled = !n; $('#pks', root).innerHTML = `${ic('send', 'sm')} ${n ? `Надіслати в чат (${n})` : 'Виберіть фото'}`; };
    const load = async reset => {
      if (reset) { pk.rows = []; pk.sel = new Set(); }
      const rows = await q(sb.from('photos').select('*').eq('folder_id', pk.folder).order('taken_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).range(pk.rows.length, pk.rows.length + 59));
      pk.rows.push(...rows); pk.more = rows.length === 60; draw();
    };
    $('#pkf', root).onchange = e => { pk.folder = e.target.value; load(true); };
    $('#pks', root).onclick = async () => { const urls = pk.rows.filter(p => pk.sel.has(p.id)).map(p => p.url); if (urls.length > 6 && !(await confirmBox(`Надіслати клієнту ${urls.length} фото?`))) return; $('#pks', root).disabled = true; await onSend(urls); pk.sel = new Set(); };
    $('#pkc', root).onclick = () => copy(pk.rows.filter(p => pk.sel.has(p.id)).map(p => p.url).join('\n'));
    await load(true);
  },
};
