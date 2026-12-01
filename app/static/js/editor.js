// Builds the text and sticker editor used in Prints and Canvas single view.
// Its controls are attached by the tab modules.
// Overlay ids are `o<time>-<counter>`; the counter keeps ids unique within one millisecond.

import { t } from './i18n.js';
import { NO_BOLD, OVERLAY_FONTS, STICKERS, ensureFont, localFontsReady, stickerImage } from './assets.js';
import { PhotoEditor } from './photo-editor.js';
import { store } from './app-state.js';
import { PhotoRender, RTL_TEXT } from './photo-render.js';
import { icon } from './icons.js';
let nextOverlayId = 1;
// First strong (letter) character decides the paragraph direction, so a Hebrew or Arabic line is typed
// and pasted right-to-left exactly as the canvas draws it (one RTL test, shared with PhotoRender).
export function textDirection(text) {
  const first = String(text || '').match(/\p{L}/u);
  return first && RTL_TEXT.test(first[0]) ? 'rtl' : 'ltr';
}
// Layers panel order: a copy of the overlays reversed, so the topmost (last drawn) comes first.
export function overlaysTopFirst(list) {
  return [...list].reverse();
}
// Move overlay `id` one step (up/down) or to an end (top/bottom) in a new array; unknown id or no-op returns a copy.
export function moveOverlay(list, id, to) {
  const out = [...list];
  const from = out.findIndex(o => o.id === id);
  if (from < 0) return out;
  const toIndex = to === 'up' ? from + 1 : to === 'down' ? from - 1 : to === 'top' ? out.length - 1 : to === 'bottom' ? 0 : from;
  if (toIndex === from || toIndex < 0 || toIndex >= out.length) return out;
  const [moved] = out.splice(from, 1);
  out.splice(toIndex, 0, moved);
  return out;
}
// Move overlay `id` to drawing-order index `toIndex` (0 = bottom, last = top) in a new array; the index
// is clamped, an unknown id is a no-op, and the input is never mutated. Used by a Layers drag.
export function moveOverlayTo(list, id, toIndex) {
  const out = [...list];
  const from = out.findIndex(o => o.id === id);
  if (from < 0) return out;
  const to = Math.max(0, Math.min(out.length - 1, Math.round(toIndex)));
  if (to === from) return out;
  const [moved] = out.splice(from, 1);
  out.splice(to, 0, moved);
  return out;
}
// Row label: first text line or sticker file name, ellipsised to 24 characters, never empty.
export function overlayLabel(o) {
  const raw = o.type === 'sticker'
    ? String(o.sticker || '').replace(/\.svg$/i, '').replace(/-/g, ' ')
    : String(o.text || '').split(/\r?\n/)[0].trim();
  const chars = Array.from(raw);
  return (chars.length > 24 ? chars.slice(0, 23).join('') + '…' : raw) || o.type;
}
// Copy of the overlay with its `hidden` flag flipped, leaving the input untouched.
export function toggleOverlayHidden(o) {
  const copy = { ...o };
  if (copy.hidden) delete copy.hidden; else copy.hidden = true;
  return copy;
}
// Create overlay controls and drag handles for the selected print frame.
// Keep overlays anchored to the frame while the underlying photo crop moves.
export function textAndStickers(root, state, refresh, preview) {
  // The Layers list id follows its panel: #prints-overlays -> #prints-layers, #canvas-overlays -> #canvas-layers.
  const layersId = `${(root.id || '').replace(/-overlays$/, '')}-layers`;
  root.innerHTML = `<h3>${t('editor_heading')}</h3>
    <div class="row"><button data-action="text">${t('editor_add_text')}</button><button data-action="palette">${t('editor_add_sticker')}</button></div>
    <div class="sticker-palette" hidden></div><p class="small palette-credit" hidden>${t('editor_credit')}</p>
    <div class="overlay-controls" hidden>
      <label class="overlay-text">${t('editor_text')}<textarea data-field="text" rows="3" dir="auto"></textarea></label>
      <label class="overlay-text">${t('editor_font')}<select data-field="font"></select></label>
      <label class="check overlay-text"><input type="checkbox" data-field="bold"> ${t('editor_bold')}</label>
      <label>${t('editor_size')}<span class="overlay-value"><input type="range" data-field="size" min="3" max="80" step="0.1"><input type="number" data-number="size" min="3" max="80" step="0.1"></span></label>
      <div class="overlay-text"><span>${t('editor_colour')}</span><div class="overlay-colors"></div><input type="color" data-field="color" title="${t('editor_custom_colour')}"></div>
      <label>${t('editor_outline')}<span class="overlay-value"><select data-field="outline"><option value="none">${t('editor_none')}</option><option value="white">${t('editor_white')}</option><option value="black">${t('editor_black')}</option><option value="custom">${t('editor_custom')}</option></select><input type="color" data-field="outlineColor" title="${t('editor_outline_colour')}"></span></label>
      <label>${t('editor_stroke_width')}<span class="overlay-value"><input type="range" data-field="strokeWidth" min="0" max="5" step="0.1"><input type="number" data-number="strokeWidth" min="0" max="5" step="0.1"></span></label>
      <label class="overlay-text">${t('editor_letter_spacing')}<span class="overlay-value"><input type="range" data-field="letterSpacing" min="-10" max="50" step="0.1"><input type="number" data-number="letterSpacing" min="-10" max="50" step="0.1"></span></label>
      <label>${t('editor_rotation')}<span class="overlay-value"><input type="range" data-field="rot" min="-180" max="180" step="1"><input type="number" data-number="rot" min="-180" max="180" step="1"></span></label>
      <label class="check"><input type="checkbox" data-magnet> ${t('editor_magnet')}</label>
      <div class="overlay-align" aria-label="${t('editor_align_margin')}">${[['align_tl','top-left'],['align_tc','top-centre'],['align_tr','top-right'],['align_ml','middle-left'],['align_centre','centre'],['align_mr','middle-right'],['align_bl','bottom-left'],['align_bc','bottom-centre'],['align_br','bottom-right']].map(([name, align]) => `<button type="button" data-align="${align}" title="${t('editor_align_' + align.replace('-', '_'))}" aria-label="${t('editor_align_' + align.replace('-', '_'))}">${icon(name)}</button>`).join('')}</div>
      <div class="row"><button data-axis="x">${t('editor_centre_horizontally')}</button><button data-axis="y">${t('editor_centre_vertically')}</button></div>
      <div class="row"><button data-action="duplicate">${t('editor_duplicate')}</button><button data-action="delete">${t('editor_delete')}</button><button data-action="front">${t('editor_to_front')}</button></div>
    </div>
    <div class="layers" hidden>
      <h4>${t('editor_layers')}</h4>
      <ul id="${layersId}" class="layer-list"></ul>
    </div>`;
  const palette = root.querySelector('.sticker-palette');
  for (const file of STICKERS) {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.sticker = file; button.title = t('editor_sticker_' + file.replace(/\.svg$/, '').replace(/-/g, '_'));
    button.setAttribute('aria-label', button.title);
    // The palette loads a sticker when it is shown (background images of a hidden element are not fetched).
    button.style.backgroundImage = `url("stickers/${file}")`; palette.append(button);
  }
  const fontPicker = root.querySelector('[data-field=font]');
  for (const font of OVERLAY_FONTS) {
    const option = document.createElement('option'); option.value = option.textContent = font; option.style.fontFamily = `"${font}"`; fontPicker.append(option);
  }
  localFontsReady.then(list => list.forEach(({ name }) => {   // optional fonts installed on this computer only
    const option = document.createElement('option'); option.value = option.textContent = name; option.style.fontFamily = `"${name}"`; fontPicker.append(option);
  }));

  for (const color of ['#ffffff', '#000000', '#ff0000', '#d4a017', '#ff69b4', '#2364d2']) {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.color = color; button.style.background = color;
    button.title = color; root.querySelector('.overlay-colors').append(button);
  }
  // selectedId is the chosen overlay of selectedItem (reset when another photo is selected);
  // guides holds the snap lines to draw while an overlay is being dragged.
  let selectedId = null, selectedItem = null, guides = null, layersSig = null;
  // The Layers section: the wrapper hides when the photo has no overlays; the list is rebuilt from sync().
  const layersWrap = root.querySelector('.layers'), layerList = root.querySelector('.layer-list');
  let magnet = true;
  magnet = store.get('ellashop-magnet', 'on') !== 'off';
  root.querySelector('[data-magnet]').checked = magnet;
  // The selected overlay object of the current photo, or null.
  const selected = () => state.item?.overlays?.find(o => o.id === selectedId) || null;
  // Show the selected overlay's values in the controls (skipping a number box the user is typing in).
  // Set a text overlay's font; fonts without a bold file lose their bold (one place for that rule).
  function applyFont(o, font) { o.font = font; if (NO_BOLD.has(font)) o.bold = false; ensureFont(o.font, o.bold); }
  // Layers list: topmost first, one row per overlay. Rebuilt only when the ids, order, hidden flags,
  // labels or the selection differ from what is rendered, because sync() also runs on every drag frame.
  function syncLayers() {
    const overlays = state.item?.overlays || [];
    layersWrap.hidden = !overlays.length;
    const rows = overlaysTopFirst(overlays);
    const sig = rows.map(x => `${x.id}:${x.hidden ? 1 : 0}:${overlayLabel(x)}`).join('|') + '#' + (selectedId || '');
    if (sig === layersSig) return;
    layersSig = sig;
    const button = (cls, glyph, label) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = cls;
      b.title = label; b.setAttribute('aria-label', label); b.innerHTML = icon(glyph);
      return b;
    };
    layerList.replaceChildren(...rows.map(x => {
      const row = document.createElement('li');
      row.className = 'layer' + (x.id === selectedId ? ' sel' : '') + (x.hidden ? ' off' : '');
      row.dataset.layer = x.id;
      row.draggable = true;
      row.title = t('editor_drag_layer');
      const name = document.createElement('span'); name.className = 'layer-name'; name.textContent = overlayLabel(x);
      const eye = button('layer-eye', 'eye', t('editor_show_hide'));
      eye.setAttribute('aria-pressed', String(!x.hidden));
      row.append(name, eye, button('layer-up', 'prev', t('editor_move_up')),
        button('layer-down', 'next', t('editor_move_down')), button('layer-del', 'delete', t('editor_remove_layer')));
      return row;
    }));
  }
  function sync() {
    if (state.item !== selectedItem) { selectedItem = state.item; selectedId = null; }
    const o = selected();
    root.querySelector('.overlay-controls').hidden = !o;
    syncLayers();
    if (!o) return;
    root.querySelectorAll('.overlay-text').forEach(el => { el.hidden = o.type !== 'text'; });
    for (const field of ['text', 'font', 'size', 'color', 'outline', 'outlineColor', 'rot', 'strokeWidth', 'letterSpacing']) {
      const input = root.querySelector(`[data-field=${field}]`);
      const value = field === 'strokeWidth' ? (o.strokeWidth ?? (o.type === 'text' ? o.size * .12 : 0)) : field === 'letterSpacing' ? (o.letterSpacing ?? 0) : field === 'outlineColor' ? (o.outlineColor || '#000000') : o[field] ?? '';
      if (input && input.value !== String(value)) input.value = value;
      const number = root.querySelector(`[data-number=${field}]`);
      if (number && document.activeElement !== number) number.value = value;
    }
    const text = root.querySelector('[data-field=text]');
    if (text && o.type === 'text') text.dir = textDirection(o.text);
    root.querySelector('[data-field=bold]').checked = !!o.bold;
    root.querySelector('[data-field=bold]').disabled = NO_BOLD.has(o.font);
    root.querySelector('[data-field=outlineColor]').disabled = o.outline !== 'custom';
    root.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('on', b.dataset.color === o.color));
  }
  // `done` false = mid-drag: refresh the page but skip the extra redraw.
  function changed(done = true) { refresh(); if (done) preview.redraw(); }
  function select(id) { selectedItem = state.item; selectedId = id; guides = null; sync(); preview.redraw(); }
  // New overlay in the middle of the frame. size is the height in mm; x/y are fractions of the frame.
  function add(type, sticker = '') {
    const it = state.item; if (!it) return;
    const o = { id: `o${Date.now()}-${nextOverlayId++}`, type, text: type === 'text' ? t('editor_congratulations') : '',
      font: 'Ella', bold: true, size: type === 'text' ? 12 : 25, color: '#ffffff', outline: type === 'text' ? 'black' : 'none',
      outlineColor: '#000000', strokeWidth: type === 'text' ? 1.44 : 0, letterSpacing: 0,
      x: .5, y: .5, rot: 0, sticker };
    it.overlays ||= []; it.overlays.push(o);
    select(o.id); changed();
  }
  // Drag a Layers row to restack: the row above or below the pointer is the landing slot, and the
  // row index is turned back into a drawing-order index (rows are topmost first, the array is not).
  let dragId = null;
  const clearDrop = () => layerList.querySelectorAll('.drop-above,.drop-below,.dragging')
    .forEach(el => el.classList.remove('drop-above', 'drop-below', 'dragging'));
  layerList.addEventListener('dragstart', e => {
    const row = e.target.closest?.('li.layer'); if (!row) return;
    dragId = row.dataset.layer;
    row.classList.add('dragging');
    e.dataTransfer?.setData('text/plain', dragId);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });
  layerList.addEventListener('dragover', e => {
    const row = e.target.closest?.('li.layer'); if (!row || !dragId) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const r = row.getBoundingClientRect(), above = e.clientY < r.top + r.height / 2;
    clearDrop();
    layerList.querySelector(`li.layer[data-layer="${dragId}"]`)?.classList.add('dragging');
    row.classList.add(above ? 'drop-above' : 'drop-below');
  });
  layerList.addEventListener('drop', e => {
    const row = e.target.closest?.('li.layer'); if (!row || !dragId) return;
    e.preventDefault();
    const rows = [...layerList.querySelectorAll('li.layer')];
    const r = row.getBoundingClientRect(), above = e.clientY < r.top + r.height / 2;
    const fromPos = rows.findIndex(x => x.dataset.layer === dragId);
    let pos = rows.indexOf(row) + (above ? 0 : 1);
    if (fromPos >= 0 && fromPos < pos) pos -= 1;   // the dragged row leaves its slot first
    const id = dragId; dragId = null; clearDrop();
    const overlays = state.item?.overlays || [];
    state.item.overlays = moveOverlayTo(overlays, id, overlays.length - 1 - pos);
    changed();
  });
  layerList.addEventListener('dragend', () => { dragId = null; clearDrop(); });
  root.addEventListener('click', e => {
    // Layers rows: the eye, arrows and bin act on their overlay; a click anywhere else on the row selects it.
    const layer = e.target.closest('li.layer');
    if (layer) {
      const id = layer.dataset.layer, overlays = state.item?.overlays || [], o = overlays.find(x => x.id === id);
      if (!o) return;
      if (e.target.closest('.layer-del')) {
        state.item.overlays = overlays.filter(x => x.id !== id);
        if (selectedId === id) select(null);
        changed(); return;
      }
      if (e.target.closest('.layer-up') || e.target.closest('.layer-down')) {
        state.item.overlays = moveOverlay(overlays, id, e.target.closest('.layer-up') ? 'up' : 'down');
        changed(); return;
      }
      if (e.target.closest('.layer-eye')) {
        const next = toggleOverlayHidden(o);   // same on/off rule as the canvas and the renderer
        if (next.hidden) o.hidden = true; else delete o.hidden;
        changed(); return;
      }
      select(id); return;
    }
    const align = e.target.closest('[data-align]'), axis = e.target.closest('[data-axis]');
    if ((align || axis) && selected()) {
      const o = selected(), f = frame(state.item, preview), g = geometry(preview.ctx, o, f);
      const extX = (Math.abs(Math.cos(g.angle)) * g.w + Math.abs(Math.sin(g.angle)) * g.h) / 2;
      const extY = (Math.abs(Math.sin(g.angle)) * g.w + Math.abs(Math.cos(g.angle)) * g.h) / 2;
      // Align buttons put the rotated box's bounding extent 5 mm from the chosen edge.
      const margin = 5 * f.mmToPx, parts = align?.dataset.align.split('-') || [];
      const x = parts[0] === 'centre' || parts[1] === 'centre' || axis?.dataset.axis === 'x' ? f.x + f.w / 2 : parts[1] === 'left' ? f.x + margin + extX : f.x + f.w - margin - extX;
      const y = parts[0] === 'centre' || parts[0] === 'middle' || axis?.dataset.axis === 'y' ? f.y + f.h / 2 : parts[0] === 'top' ? f.y + margin + extY : f.y + f.h - margin - extY;
      if (align || axis?.dataset.axis === 'x') o.x = Math.max(0, Math.min(1, (x - f.x) / f.w));
      if (align || axis?.dataset.axis === 'y') o.y = Math.max(0, Math.min(1, (y - f.y) / f.h));
      changed(); return;
    }
    const sticker = e.target.closest('[data-sticker]'); if (sticker) { add('sticker', sticker.dataset.sticker); return; }
    const color = e.target.closest('[data-color]'); if (color && selected()) { selected().color = color.dataset.color; changed(); return; }
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'text') add('text');
    else if (action === 'palette') { palette.hidden = !palette.hidden; root.querySelector('.palette-credit').hidden = palette.hidden; }
    else if (action === 'delete' && selected()) { state.item.overlays = state.item.overlays.filter(o => o.id !== selectedId); select(null); changed(); }
    else if (action === 'duplicate' && selected()) {
      const o = { ...selected(), id: `o${Date.now()}-${nextOverlayId++}`, x: Math.min(1, selected().x + .04), y: Math.min(1, selected().y + .04) };
      state.item.overlays.push(o); select(o.id); changed();
    } else if (action === 'front' && selected()) {
      const o = selected(); state.item.overlays = state.item.overlays.filter(x => x !== o); state.item.overlays.push(o); changed();
    }
  });
  root.addEventListener('input', e => {
    if (e.target.matches('[data-magnet]')) { magnet = e.target.checked; guides = null; store.set('ellashop-magnet', magnet ? 'on' : 'off'); preview.redraw(); return; }
    const field = e.target.dataset.field, o = selected(); if (!field || !o) return;
    // Typing \n or /n inserts a line break (for keyboards where Enter is awkward in the box).
    if (field === 'text') {
      e.target.value = e.target.value.replace(/\\n|\/n/g, '\n');
      e.target.dir = textDirection(e.target.value);
    }
    o[field] = ['size', 'rot', 'strokeWidth', 'letterSpacing'].includes(field) ? +e.target.value : field === 'bold' ? e.target.checked : e.target.value;
    if (field === 'font') applyFont(o, o.font);
    else if (field === 'bold') ensureFont(o.font, o.bold);
    sync(); changed(false);
  });
  root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-number]')) { e.preventDefault(); e.target.blur(); } });
  root.addEventListener('change', e => {
    const field = e.target.dataset.number, o = selected(); if (!field || !o) return;
    const n = +e.target.value, min = +e.target.min, max = +e.target.max;
    if (e.target.value !== '' && Number.isFinite(n)) o[field] = Math.max(min, Math.min(max, n));
    sync(); changed();
  });
  root.addEventListener('change', e => { if (e.target.dataset.field) changed(); });
  // The photo rectangle on the canvas (the front crop on Canvas), with mm-to-px scale.
  function frame(item, pv) { return PhotoEditor.overlayFrame(item, pv.frontRect(item, pv.canvas.width, pv.canvas.height)); }
  // Pointer position in canvas pixels (CSS size differs from canvas size).
  function point(e, pv) { const r = pv.canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * pv.canvas.width / r.width, y: (e.clientY - r.top) * pv.canvas.height / r.height }; }
  // Overlay box in canvas px: centre (cx, cy), size, and rotation in radians.
  function geometry(ctx, o, f) {
    const box = PhotoRender.overlayBox(ctx, o, f), cx = f.x + o.x * f.w, cy = f.y + o.y * f.h;
    return { ...box, cx, cy, angle: (o.rot || 0) * Math.PI / 180 };
  }
  // Canvas point -> coordinates relative to the overlay's centre, un-rotated.
  function local(p, g) { const dx = p.x - g.cx, dy = p.y - g.cy; return { x: dx * Math.cos(g.angle) + dy * Math.sin(g.angle), y: -dx * Math.sin(g.angle) + dy * Math.cos(g.angle) }; }
  // Inverse of local(): overlay-relative (x, y) -> canvas point.
  function handle(g, x, y) { return { x: g.cx + x * Math.cos(g.angle) - y * Math.sin(g.angle), y: g.cy + x * Math.sin(g.angle) + y * Math.cos(g.angle) }; }
  // Resolve rotated handle geometry before choosing drag, resize, or rotation.
  function hit(e, item, pv) {
    // Handles: resize at the bottom-right corner, rotate on a stem 24 px above the top edge; 11 px grab radius.
    const p = point(e, pv), f = frame(item, pv), ctx = pv.ctx, radius = 11 * devicePixelRatio;
    const sel = selected();
    // A hidden overlay may stay selected (drawSelection boxes it) but its handles stay inert.
    if (sel && !sel.hidden) {
      const g = geometry(ctx, sel, f), resize = handle(g, g.w / 2, g.h / 2), rotate = handle(g, 0, -g.h / 2 - 24 * devicePixelRatio);
      if (Math.hypot(p.x - resize.x, p.y - resize.y) < radius) return { o: sel, mode: 'resize', p, f, g };
      if (Math.hypot(p.x - rotate.x, p.y - rotate.y) < radius) return { o: sel, mode: 'rotate', p, f, g };
    }
    // Topmost overlay first (last drawn), with a 3 px tolerance around the box; hidden overlays are not hittable.
    for (const o of [...(item.overlays || [])].reverse()) {
      if (o.hidden) continue;
      const g = geometry(ctx, o, f), q = local(p, g);
      if (Math.abs(q.x) <= g.w / 2 + 3 * devicePixelRatio && Math.abs(q.y) <= g.h / 2 + 3 * devicePixelRatio) return { o, mode: 'move', p, f, g };
    }
    return null;
  }
  // Returns the drag state (hit info plus the overlay's starting values) or null when nothing was hit.
  function pointerDown(e, item, pv) {
    if (item !== selectedItem) sync();
    const h = hit(e, item, pv);
    select(h?.o.id || null);
    if (!h) return null;
    return { ...h, x: h.o.x, y: h.o.y, size: h.o.size, rot: h.o.rot,
      distance: Math.hypot(h.p.x - h.g.cx, h.p.y - h.g.cy), startAngle: Math.atan2(h.p.y - h.g.cy, h.p.x - h.g.cx) };
  }
  // Transform pointer movement into the selected overlay's frame coordinates.
  // Snap its edges or centre to the print bounds, safe margin, and other overlays.
  function pointerMove(e, drag, item, pv) {
    const p = point(e, pv), o = drag.o;
    if (drag.mode === 'move') {
      o.x = Math.max(0, Math.min(1, drag.x + (p.x - drag.p.x) / drag.f.w));
      o.y = Math.max(0, Math.min(1, drag.y + (p.y - drag.p.y) / drag.f.h));
      guides = null;
      if (magnet && !e.altKey) {
        // Snap targets: frame edges, a 5 mm safe margin, the centre, and other overlays' edges/centres;
        // snapping triggers within 2 mm, and Alt disables it.
        const f = drag.f, g = geometry(pv.ctx, o, f), margin = 5 * f.mmToPx, threshold = 2 * f.mmToPx;
        // ex/ey: half the rotated box's bounding width/height, so its edges (not its centre) snap.
        const ex = (Math.abs(Math.cos(g.angle)) * g.w + Math.abs(Math.sin(g.angle)) * g.h) / 2;
        const ey = (Math.abs(Math.sin(g.angle)) * g.w + Math.abs(Math.cos(g.angle)) * g.h) / 2;
        const targetsX = [{ at: f.x, edge: true }, { at: f.x + margin, edge: true }, { at: f.x + f.w / 2, edge: false },
          { at: f.x + f.w - margin, edge: true }, { at: f.x + f.w, edge: true }];
        const targetsY = [{ at: f.y, edge: true }, { at: f.y + margin, edge: true }, { at: f.y + f.h / 2, edge: false },
          { at: f.y + f.h - margin, edge: true }, { at: f.y + f.h, edge: true }];
        for (const other of item.overlays || []) if (other !== o) {
          const og = geometry(pv.ctx, other, f);
          const ox = (Math.abs(Math.cos(og.angle)) * og.w + Math.abs(Math.sin(og.angle)) * og.h) / 2;
          const oy = (Math.abs(Math.sin(og.angle)) * og.w + Math.abs(Math.cos(og.angle)) * og.h) / 2;
          targetsX.push({ at: og.cx - ox, edge: true }, { at: og.cx, edge: false }, { at: og.cx + ox, edge: true });
          targetsY.push({ at: og.cy - oy, edge: true }, { at: og.cy, edge: false }, { at: og.cy + oy, edge: true });
        }
        // Choose the nearest guide within the magnetic threshold.
        function snap(center, extent, targets) {
          let best = null;
          for (const target of targets) for (const offset of target.edge ? [-extent, extent] : [0]) {
            const delta = target.at - (center + offset), score = Math.abs(delta) * (target.edge ? 1 : .6); // centres win close calls
            if (Math.abs(delta) <= threshold && (!best || score < best.score)) best = { delta, score, target: target.at };
          }
          return best;
        }
        const sx = snap(g.cx, ex, targetsX), sy = snap(g.cy, ey, targetsY);
        if (sx) o.x = Math.max(0, Math.min(1, o.x + sx.delta / f.w));
        if (sy) o.y = Math.max(0, Math.min(1, o.y + sy.delta / f.h));
        if (sx || sy) guides = { x: sx?.target, y: sy?.target, f };
      }
    } else if (drag.mode === 'resize') {
      // Size scales with the pointer's distance from the centre relative to where the drag started; 3-80 mm like the slider.
      o.size = Math.max(3, Math.min(80, drag.size * Math.hypot(p.x - drag.g.cx, p.y - drag.g.cy) / Math.max(1, drag.distance)));
    // The +540 keeps the modulo positive and wraps the result into -180..180 degrees.
    } else o.rot = Math.round((drag.rot + (Math.atan2(p.y - drag.g.cy, p.x - drag.g.cx) - drag.startAngle) * 180 / Math.PI + 540) % 360 - 180);
  }
  // Dashed box, resize/rotate handles and snap guides for the selected overlay.
  function drawSelection(ctx, item, pv) {
    if (item !== selectedItem) sync();
    const o = selected(); if (!o || pv.canvas.hidden) return;
    const g = geometry(ctx, o, frame(item, pv)), k = devicePixelRatio;
    if (guides) {
      ctx.save(); ctx.beginPath(); ctx.rect(guides.f.x, guides.f.y, guides.f.w, guides.f.h); ctx.clip();
      ctx.strokeStyle = '#e00091'; ctx.lineWidth = k;
      if (guides.x !== undefined) { ctx.beginPath(); ctx.moveTo(guides.x, guides.f.y); ctx.lineTo(guides.x, guides.f.y + guides.f.h); ctx.stroke(); }
      if (guides.y !== undefined) { ctx.beginPath(); ctx.moveTo(guides.f.x, guides.y); ctx.lineTo(guides.f.x + guides.f.w, guides.y); ctx.stroke(); }
      ctx.restore();
    }
    ctx.save(); ctx.translate(g.cx, g.cy); ctx.rotate(g.angle);
    ctx.strokeStyle = '#141414'; ctx.lineWidth = 2 * k; ctx.setLineDash([5 * k, 4 * k]);
    ctx.strokeRect(-g.w / 2, -g.h / 2, g.w, g.h); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(0, -g.h / 2); ctx.lineTo(0, -g.h / 2 - 24 * k); ctx.stroke();
    for (const [x, y] of [[g.w / 2, g.h / 2], [0, -g.h / 2 - 24 * k]]) {
      ctx.beginPath(); ctx.arc(x, y, 7 * k, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }
  // Cursor for the hovered handle or overlay, or null for the stage's default.
  function cursor(e, item, pv) { const h = item && hit(e, item, pv); return h ? h.mode === 'move' ? 'move' : h.mode === 'resize' ? 'nwse-resize' : 'crosshair' : null; }
  function doubleClick(e, pv) { const h = state.item && hit(e, state.item, pv); if (h?.o.type === 'text') { select(h.o.id); root.querySelector('textarea').focus(); } }
  function clearGuides() { guides = null; preview.redraw(); }
  // Keyboard helpers (PhotoUI.keys): add a text overlay, list the picker's fonts, set the selected text's font.
  // A new text starts in its box with the placeholder selected, so typing replaces it.
  function addText() {
    add('text');
    const box = root.querySelector('[data-field=text]');
    if (box) { box.focus(); box.select(); }
  }
  const fontChoices = () => [...fontPicker.options].map(option => option.value);
  function setFont(font) {
    const o = selected(); if (!o || o.type !== 'text') return false;
    applyFont(o, font); sync(); return true;
  }
  // Step `delta` fonts through the picker's order, wrapping at both ends (Shift+↑ / Shift+↓).
  function cycleFont(delta) {
    const o = selected(); if (!o || o.type !== 'text') return false;
    const choices = fontChoices(); if (choices.length < 2) return false;
    const at = choices.indexOf(o.font);
    return setFont(choices[(((at < 0 ? 0 : at) + delta) % choices.length + choices.length) % choices.length]);
  }
  return { sync, select, selected, changed, pointerDown, pointerMove, drawSelection, cursor, doubleClick,
    clearGuides, addText, fontChoices, setFont, cycleFont };
}
