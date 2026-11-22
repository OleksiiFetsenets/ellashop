// Shared page UI: the controls every photo page repeats (drop zone, photo list, grid/single view bar,
// stage, orientation, fill mode, blur, adjust row, measurements, composition guides, save buttons,
// status) built once from a page prefix, plus the wiring that connects them to the Photo Editor
// and the Render engine. Text comes from data-i18n ids (app/static/lang/en/page.json), so
// applyStrings() translates the built markup like the hand-written one.
// Loaded by index.html after photo-editor.js and photo-render.js.
//
// Derived from (originals are unchanged, except renderQueue / photoGrid, which moved here from prints.js):
//   PhotoUI.dropZone / stage / orientSeg / fillModeSeg / blurControls / adjustRow / guideChecks /
//   saveActions / status                  ← index.html #prints and #canvas-view sections (same classes and ids
//                                           with the page prefix, e.g. canvas-rot-l, canvas-zoom)
//   PhotoUI.wireAdjust                    ← prints.js #rot-l/#rot-r/#zoom/#reset, canvas.js equivalents
//   PhotoUI.syncAdjust                    ← prints.js syncPrintControls (zoom, tilt, segments)
//   PhotoUI.wireGuides                    ← shortcuts.js measurement and composition loops (incl. Collage)
//   PhotoUI.keys                          ← shortcuts.js overlay, zoom, pan/tilt, view and O key handlers
//   PhotoUI.wireSave                      ← prints.js #save-one/#save-all, canvas.js, passport.js, collage.js
//   PhotoUI.renderQueue / photoGrid       ← prints.js renderQueue / photoGrid
//   PhotoUI.photoCanvas / paintCached     ← photoGrid card pan and cached paint; collage.js cell pan, wheel zoom and paint
//   PhotoUI.stepBar / neighbour           ← photoGrid Prev/Next/count; collage.js single view uses them too
//   PhotoUI.tabs                          ← collage.js renderCollageTabs and passport.js ppTabs
//   wireDrop, wireSeg, setSeg             ← reused from ui.js as they are

import { applyStrings, t } from './i18n.js';
import { $, setStatus } from './dom.js';
import { PhotoEditor } from './photo-editor.js';
import { drawComposition, setSeg } from './ui.js';
import { PhotoRender } from './photo-render.js';
import { assetVersion } from './assets.js';
import { gridTarget } from './grid-nav.js';
import { icon } from './icons.js';

export const PhotoUI = (() => {
  // Parse an HTML string into a DocumentFragment.
  const html = s => { const tpl = document.createElement('template'); tpl.innerHTML = s.trim(); return tpl.content; };
  // localStorage wrapper that never throws (private mode, blocked storage).
  const store = {
    get(key, fallback = '') { try { return localStorage.getItem(key) ?? fallback; } catch (_) { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch (_) { /* storage may be unavailable */ } },
  };

  // ------------------------------------------------------------ markup

  // Replace a placeholder element with built parts and translate them.
  function mount(placeholder, ...parts) {
    const box = document.createElement('div');
    box.append(...parts);
    applyStrings(box);
    placeholder.replaceWith(...box.childNodes);
  }

  // `p` is the page prefix ("prints", "canvas"): every id built below is `${p}-...`.
  function dropZone(p) {
    return html(`
      <label class="drop" id="${p}-drop">
        <input type="file" id="${p}-file" accept="image/*,.zip" multiple hidden>
        <strong data-i18n="page_drop_photos_here"></strong><br><span data-i18n="page_or_click_to_choose"></span>
      </label>
      <button class="ghost wide" data-incoming="${p}" data-i18n="page_load_from_incoming_folder"></button>
      <ul id="${p}-queue" class="queue"></ul>`);
  }

  // View bar (grid/single, prev/next), grid, preview canvas and hint inside a .stage element.
  function stage(p, hintId) {
    return html(`
      <div class="stage" id="${p}-stage">
        <div class="view-bar" id="${p}-view-bar" hidden>
          <div class="seg"><button data-view="grid" data-i18n="page_grid"></button><button data-view="single" data-i18n="page_single"></button></div>
          <button data-step="-1" data-i18n="page_prev"></button><span class="view-count"></span><button data-step="1" data-i18n="page_next"></button>
        </div>
        <div class="photo-grid" id="${p}-grid" hidden></div>
        <canvas id="${p}-canvas"></canvas>
        <p class="hint" id="${p}-hint" data-i18n="${hintId}"></p>
      </div>`);
  }

  function orientSeg(p) {
    return html(`
      <h3 data-i18n="page_orientation"></h3>
      <div class="seg" id="${p}-orient">
        <button data-v="auto" class="on" data-i18n="page_auto"></button>
        <button data-v="portrait" data-i18n="page_portrait"></button>
        <button data-v="landscape" data-i18n="page_landscape"></button>
      </div>`);
  }

  // heading / labels override the title and the three button texts (Collage: "Selected cell", short labels).
  function fillModeSeg(p, { heading = 'page_fill', labels = ['page_crop_to_fill', 'page_fit_white_border', 'page_fit_blurred_border'] } = {}) {
    return html(`
      <h3 data-i18n="${heading}"></h3>
      <div class="seg" id="${p}-mode">
        <button data-v="fill" class="on" data-i18n="${labels[0]}"></button>
        <button data-v="fit" data-i18n="${labels[1]}"></button>
        <button data-v="blur" data-i18n="${labels[2]}"></button>
      </div>`);
  }

  // Hidden until the fill mode is 'blur' (Prints); Canvas always shows it ({ hidden: false }).
  function blurControls(p, { hidden = true } = {}) {
    return html(`
      <div id="${p}-blur-controls"${hidden ? ' hidden' : ''}>
        <h3 data-i18n="page_blur_type"></h3>
        <div class="seg" id="${p}-blur">
          <button data-v="motion" class="on" data-i18n="page_motion"></button>
          <button data-v="gaussian" data-i18n="page_gaussian"></button>
        </div>
        <h3 data-i18n="page_strength"></h3>
        <input type="range" id="${p}-strength" min="1" max="100" value="50">
      </div>`);
  }

  // Rotate buttons and Reset, then a full-width Zoom slider and a Tilt slider (−20…20°) with a number box to type the angle.
  // heading: false leaves the "Adjust" title out (Collage titles the whole group "Selected cell").
  // rotate: false leaves the 90° buttons out (Passport); zoom gives the slider range (Passport zooms 0.3–15,
  // the PhotoEditor.clampZoom range for free items).
  function adjustRow(p, { heading = true, rotate = true, zoom = [1, 6] } = {}) {
    return html(`
      ${heading ? `<h3 data-i18n="page_adjust"></h3>
      ` : ''}<div class="row">
        ${rotate ? `<button id="${p}-rot-l" data-i18n-title="page_rotate_left">${icon('rotate_left')}</button>
        <button id="${p}-rot-r" data-i18n-title="page_rotate_right">${icon('rotate_right')}</button>` : ''}
        <button id="${p}-reset" class="adjust-reset" data-i18n-title="page_reset_crop" data-i18n="page_reset"></button>
      </div>
      <label class="row slider-row"><span class="slider-label" data-i18n="page_zoom"></span>
        <input type="range" id="${p}-zoom" min="${zoom[0]}" max="${zoom[1]}" step="0.01" value="1" data-i18n-aria-label="page_zoom"></label>
      <div class="row slider-row"><label class="slider-label" for="${p}-tilt-range" data-i18n="page_tilt"></label>
        <input type="range" id="${p}-tilt-range" min="-20" max="20" step="0.1" value="0" data-i18n-aria-label="page_tilt">
        <input type="number" id="${p}-tilt" class="tilt-value" min="-20" max="20" step="0.1" value="0" data-i18n-aria-label="page_tilt"> °</div>`);
  }

  // Measurements checkbox and composition guide picker with its ↻ button.
  // measure: false leaves the checkbox out (Collage); hiddenRow gives the picker row the id `${p}-composition-row`
  // and starts it hidden, so the page can show it only in single view (Collage).
  function guideChecks(p, { composition = true, measure = true, hiddenRow = false } = {}) {
    return html(`
      ${measure ? `<label class="check"><input type="checkbox" id="${p}-measure"> <span data-i18n="page_show_measurements_cm"></span></label>` : ''}
      ${composition ? `<label class="check composition-row"${hiddenRow ? ` id="${p}-composition-row" hidden` : ''}><span data-i18n="page_composition_guides"></span> <select id="${p}-composition">
        <option value="" data-i18n="page_none"></option><option value="thirds" data-i18n="page_rule_of_thirds"></option><option value="golden" data-i18n="page_golden_ratio"></option>
        <option value="spiral" data-i18n="page_fibonacci_spiral"></option><option value="diagonals" data-i18n="page_diagonals"></option>
        <option value="triangles" data-i18n="page_golden_triangles"></option><option value="perspective" data-i18n="page_perspective"></option>
      </select><button type="button" id="${p}-composition-turn" data-i18n-title="page_turn_flip_the_guide_key_o">${icon('turn')}</button></label>` : ''}`);
  }

  // Save one / Save all buttons and the status line. Label ids differ per page; announce: true adds
  // role="status" to the status line (Collage).
  function saveActions(p, { one, all = 'page_save_all', announce = false }) {
    return html(`
      <div class="actions">
        <button id="${p}-save-one" class="primary" data-i18n="${one}"></button>
        ${all ? `<button id="${p}-save-all" class="primary" data-i18n="${all}"></button>` : ''}
      </div>
      <p class="status" id="${p}-status"${announce ? ' role="status"' : ''}></p>`);
  }

  // ------------------------------------------------------------ wiring

  // Rotate, reset, zoom and tilt sliders for the selected item. `changed` runs after every button edit,
  // `redraw` after each slider step.
  function wireAdjust(p, { item, changed, redraw }) {
    // Wrap an edit: run it on the selected item (if any), then let the page refresh.
    const act = fn => () => { const it = item(); if (it) { fn(it); changed(); } };
    $(`#${p}-rot-l`)?.addEventListener('click', act(it => PhotoEditor.rotate(it, -90)));
    $(`#${p}-rot-r`)?.addEventListener('click', act(it => PhotoEditor.rotate(it, 90)));
    $(`#${p}-reset`).addEventListener('click', act(it => PhotoEditor.reset(it)));
    $(`#${p}-zoom`).addEventListener('input', e => { const it = item(); if (it) { PhotoEditor.setZoom(it, +e.target.value); redraw(); } });
    // Slider and number box both set the tilt (clamped to ±20°) and show it in the other one.
    const tilt = (e, other) => {
      const it = item(), value = parseFloat(e.target.value); if (!it || !Number.isFinite(value)) return;
      PhotoEditor.setTilt(it, value); PhotoEditor.manual(it);
      $(other).value = it.tilt; redraw();
    };
    $(`#${p}-tilt-range`).addEventListener('input', e => tilt(e, `#${p}-tilt`));
    $(`#${p}-tilt`).addEventListener('change', e => { tilt(e, `#${p}-tilt-range`); e.target.value = item()?.tilt ?? 0; });
  }

  // Show the selected item's values in the shared controls (whichever of them the page has).
  function syncAdjust(p, it) {
    const el = id => document.getElementById(`${p}-${id}`);
    if (it) {
      if (el('orient')) setSeg(el('orient'), it.orient);
      if (el('mode')) setSeg(el('mode'), it.mode);
      if (el('blur')) setSeg(el('blur'), it.blur);
      if (el('strength')) el('strength').value = it.strength;
      el('zoom').value = it.zoom;
      el('tilt-range').value = it.tilt;
      if (document.activeElement !== el('tilt')) el('tilt').value = +it.tilt.toFixed(1);
    }
    if (el('blur-controls') && el('mode')) el('blur-controls').hidden = !it || it.mode !== 'blur';
    // Zoom has no meaning in fit/blur modes, so the slider is disabled there.
    el('zoom').disabled = !it || !PhotoEditor.canZoom(it);
    el('tilt-range').disabled = el('tilt').disabled = !it;
  }

  // Measurements and composition guides, remembered per page; ↻ (or O) turns the guide.
  function wireGuides(p, stageView, key = p) {
    const box = $(`#${p}-measure`);
    if (box) {
      box.checked = store.get('ellashop-measure-' + key) === 'on';
      stageView.showMeasure = box.checked;
      box.addEventListener('change', () => {
        stageView.showMeasure = box.checked; stageView.draw();
        store.set('ellashop-measure-' + key, box.checked ? 'on' : 'off');
      });
    }
    const select = $(`#${p}-composition`), turn = $(`#${p}-composition-turn`);
    if (!select) return;
    select.value = store.get('ellashop-composition-' + key);
    stageView.compositionTurn = +store.get('ellashop-composition-turn-' + key, '0');
    stageView.composition = select.value;
    const save = () => { store.set('ellashop-composition-' + key, select.value); store.set('ellashop-composition-turn-' + key, stageView.compositionTurn); };
    const setComposition = value => { select.value = value; stageView.composition = value; stageView.draw(); save(); };
    stageView.setComposition = setComposition;
    // Digit hotkeys follow the picker's order, without the empty "none" entry (1 = first guide).
    stageView.compositionKeys = [...select.options].map(o => o.value).filter(Boolean);
    select.addEventListener('change', () => setComposition(select.value));
    // compositionTurn counts quarter turns (0-3) of the guide.
    stageView.turnComposition = () => { stageView.compositionTurn = ((stageView.compositionTurn || 0) + 1) % 4; stageView.draw(); save(); };
    turn.addEventListener('click', stageView.turnComposition);
  }

  // Save one / Save all with status messages. `save(it)` returns the saved path (PhotoRender.exportItem),
  // or null when the user cancelled: nothing is reported or counted then (Collage's empty-cell confirm).
  // msg: { saving, savedFile, savingCount, savedAll } translation ids for this page.
  function wireSave(p, { item, items, save, msg, folder = () => '' }) {
    const st = $(`#${p}-status`);
    $(`#${p}-save-one`).addEventListener('click', async () => {
      const it = item(); if (!it) return;
      try { setStatus(st, t(msg.saving)); const path = await save(it); if (path) setStatus(st, t(msg.savedFile, path)); }
      catch (e) { setStatus(st, e.message, true); }
    });
    $(`#${p}-save-all`)?.addEventListener('click', async () => {
      const list = items(); if (!list.length) return;
      try {
        const saved = await PhotoRender.exportAll(list, save, (i, n) => setStatus(st, t(msg.savingCount, i, n)));
        setStatus(st, t(msg.savedAll, saved.length, folder()));
      } catch (e) { setStatus(st, e.message, true); }
    });
  }

  // ------------------------------------------------------------ photo list and grid

  // Left-side photo list: thumbnail, name, label, remove button.
  function renderQueue(state, q, refresh, label) {
    q.innerHTML = '';
    state.items.forEach(it => {
      const li = document.createElement('li');
      li.className = it === state.sel ? 'sel' : '';
      li.innerHTML = `<img src="${it.img.src}"><div class="meta"><div class="name"></div><div class="fmt"></div></div><button class="del" title="${t('prints_remove')}">${icon('close')}</button>`;
      li.querySelector('.name').textContent = it.name;
      li.querySelector('.fmt').textContent = label(it);
      li.addEventListener('click', e => {
        if (e.target.closest('.del')) {
          state.items = state.items.filter(x => x !== it);
          if (state.sel === it) state.sel = state.items[0] || null;
        } else state.sel = it;
        refresh();
      });
      q.appendChild(li);
    });
  }

  // The photo `delta` places after `sel` in `list` (null past either end); drives Prev/Next.
  function neighbour(list, sel, delta) { return list[list.indexOf(sel) + delta] || null; }

  // Prev / Next buttons and "n / total" counter of a view bar: shown in single view only.
  function stepBar(bar, list, sel, single) {
    const i = list.indexOf(sel), n = list.length;
    bar.querySelectorAll('[data-step]').forEach(b => {
      b.hidden = !single;
      b.disabled = b.dataset.step === '-1' ? sel === list[0] : sel === list[n - 1];
    });
    const counter = bar.querySelector('.view-count');
    counter.hidden = !single; counter.textContent = `${Math.max(0, i + 1)} / ${n}`;
  }

  // Draw `item` on `canvas` at W x H pixels, only when something that affects its pixels changed.
  // `extraKey` separates callers (page name, sheet density). Returns true when it painted.
  function paintCached(canvas, item, mm, W, H, render, extraKey = '') {
    // PhotoRender.renderKey owns the photo fields; previews also depend on drawn overlays and loaded assets.
    const key = PhotoRender.renderKey(item, [extraKey, mm.w, mm.h, W, H])
      + '|' + JSON.stringify(item.overlays || []) + '|' + assetVersion;
    if (canvas._renderKey === key) return false;
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    render(canvas.getContext('2d'), item, W, H);
    canvas._renderKey = key;
    return true;
  }

  // Every small photo canvas (grid card, collage cell) edits the same way: drag pans the crop,
  // the wheel zooms. Pages only say how to repaint and what to do once the change settles.
  //   frontRect  where the crop sits on the canvas (default: all of it)
  //   onSelect   pointer went down on it;  onMove  repaint after each pan or zoom step
  //   onDone     after a drag that moved, or 250 ms after the last wheel step (one save per burst)
  // The page's own scrolling is blocked only while the photo can zoom (not in fit / blurred-border mode).
  function photoCanvas(canvas, item, { frontRect = (it, W, H) => ({ x: 0, y: 0, w: W, h: H }), onSelect, onMove, onDone, locked = () => false }) {
    let last = null, moved = false, wheelTimer = 0;
    canvas.addEventListener('pointerdown', e => {
      if (locked()) return;
      onSelect?.();
      last = [e.clientX, e.clientY]; moved = false; canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!last) return;
      PhotoEditor.pan(item, canvas, frontRect, e.clientX - last[0], e.clientY - last[1]);
      last = [e.clientX, e.clientY]; moved = true;
      PhotoEditor.manual(item);
      onMove?.();
    });
    canvas.addEventListener('pointerup', () => { last = null; if (moved) onDone?.(); });
    canvas.addEventListener('pointercancel', () => { last = null; });
    canvas.addEventListener('wheel', e => {
      if (locked()) return;
      if (!PhotoEditor.wheelZoom(item, e)) return;
      e.preventDefault();
      onMove?.();
      clearTimeout(wheelTimer); wheelTimer = setTimeout(() => onDone?.(), 250);
    }, { passive: false });
  }

  // Tab strip (Collage sheets, Passport photos): a pick button and a close button per tab.
  //   cls          the page's class names { tab, pick, name, close, state } (state only with `state`)
  //   label(x, i)  tab text;  state?(x) -> { text, title } status badge;  active(x)
  //   onPick(x, i), onClose(x, i)
  function tabs(container, list, { cls, label, state, active, onPick, onClose, closeTitle }) {
    container.replaceChildren();
    list.forEach((x, i) => {
      const tab = document.createElement('div');
      tab.className = cls.tab + (active(x) ? ' active' : '');
      const pick = document.createElement('button');
      pick.className = cls.pick; pick.type = 'button';
      const name = document.createElement('span');
      name.className = cls.name; name.textContent = label(x, i);
      pick.append(name);
      if (state) {
        const badge = document.createElement('span'), s = state(x);
        badge.className = cls.state; badge.textContent = s.text; badge.title = s.title;
        pick.append(badge);
      }
      pick.addEventListener('click', () => onPick(x, i));
      const close = document.createElement('button');
      close.className = cls.close; close.type = 'button'; close.title = closeTitle; close.innerHTML = icon('close');
      close.addEventListener('click', e => { e.stopPropagation(); onClose(x, i); });
      tab.append(pick, close); container.append(tab);
    });
  }

  // Grid and single views kept in step; cards can be dragged to move the crop.
  // `state` has items, sel, view and preview (a PhotoEditor.Stage). `kind` keys the card cache.
  function photoGrid(state, stageEl, grid, bar, hint, label, sizeMM, render, refresh, kind, save) {
    const cards = new WeakMap();
    stageEl.classList.add('photo-stage');
    // Browsing (locked) vs editing the selected photo. Runtime only, never saved.
    let editing = false, lastSel = null, thirds = false;
    function setEditing(on) {
      editing = !!on && !!state.sel;
      if (!editing) state.preview.overlayEditor?.select(null);
      update();
    }
    const toggleEditing = () => setEditing(!editing);
    // Rule-of-thirds overlay on the card being edited (key 1); hidden whenever editing stops.
    function toggleThirds() { if (editing) { thirds = !thirds; update(); } }
    // The stage follows this grid: browsing blocks drag/zoom there; a plain click toggles editing.
    state.preview.locked = () => !editing;
    state.preview.onActivate = toggleEditing;
    // Switch between 'grid' and 'single' view (does nothing with no photos).
    function choose(view) { if (state.items.length) { state.view = view; editing = false; state.preview.overlayEditor?.select(null); update(); save?.(); } }
    // Select the previous (-1) or next (+1) photo in single view.
    function step(delta) {
      const next = neighbour(state.items, state.sel, delta);
      if (next) { state.sel = next; editing = false; refresh(); }
    }
    // Arrow keys in the grid: move the selection by what the user sees (rows and columns).
    function move(key) {
      if (grid.hidden) return;
      const els = [...grid.children];
      const from = state.items.indexOf(state.sel);
      const to = gridTarget(els.map(el => el.getBoundingClientRect()), from, key,
        getComputedStyle(grid).direction === 'rtl');
      if (to == null || to === from) return;
      state.sel = state.items[to];
      state.preview.overlayEditor?.select(null);
      refresh();
      grid.children[to]?.scrollIntoView({ block: 'nearest' });
    }
    bar.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.view) choose(b.dataset.view);
      else if (b.dataset.step) step(+b.dataset.step);
    });
    function paint(card, it) {
      // Thumbnails are drawn about 300 CSS px on the long side.
      const mm = sizeMM(it), scale = 300 * devicePixelRatio / Math.max(mm.w, mm.h);
      const W = Math.max(1, Math.round(mm.w * scale)), H = Math.max(1, Math.round(mm.h * scale));
      const canvas = card.querySelector('canvas');
      const guide = thirds && editing && it === state.sel;
      // The guide is part of the cache key, so toggling it repaints; on a cache hit the canvas already
      // holds it, and drawing again would stack semi-transparent strokes.
      if (paintCached(canvas, it, mm, W, H, render, kind + (guide ? '|thirds' : '')) && guide) {
        drawComposition(canvas.getContext('2d'), state.preview.frontRect(it, W, H), 'thirds', 0);
      }
    }
    function makeCard(it) {
      const card = document.createElement('div');
      card.className = 'photo-card';
      card.innerHTML = `<button class="eye" title="${t('prints_open_single_view')}">${icon('eye')}</button><canvas></canvas><div class="name"></div><div class="fmt"></div>`;
      // Click selects; clicking the selected card toggles editing. A drag must not count as a click.
      let dragged = false;
      card.addEventListener('click', () => {
        if (dragged) { dragged = false; return; }
        if (state.sel !== it) { state.sel = it; editing = false; refresh(); }
        else toggleEditing();
      });
      card.querySelector('.eye').addEventListener('click', e => { e.stopPropagation(); state.sel = it; editing = false; state.view = 'single'; refresh(); });
      // Dragging a thumbnail pans the crop, but only while this photo is being edited.
      photoCanvas(card.querySelector('canvas'), it, {
        frontRect: state.preview.frontRect,
        locked: () => !editing || state.sel !== it,
        onSelect: () => { if (state.sel !== it) { state.sel = it; refresh(); } },
        onMove: () => { dragged = true; paint(card, it); },
        onDone: refresh,
      });
      cards.set(it, card);
      return card;
    }
    // The visible thumbnail canvas of a photo, or null when the grid is hidden or the card is not shown.
    function cardCanvas(it) {
      return !grid.hidden && cards.get(it)?.isConnected ? cards.get(it).querySelector('canvas') : null;
    }
    function update() {
      // A selection change from anywhere (queue, removal) leaves editing.
      if (state.sel !== lastSel) { lastSel = state.sel; editing = false; }
      // Default view: grid for several photos, single for one. Grid cards are rebuilt only for the active tab.
      const count = state.items.length, view = state.view || (count > 1 ? 'grid' : 'single');
      const single = view === 'single';
      bar.hidden = !count; grid.hidden = !count || single;
      state.preview.canvas.hidden = !single;
      hint.hidden = !!count && !single;
      bar.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view));
      stepBar(bar, state.items, state.sel, single);
      stageEl.classList.toggle('editing', editing);
      grid.classList.toggle('grid-editing', editing);
      state.preview.canvas.classList.toggle('editing', editing);
      if (grid.hidden || !stageEl.closest('.view.active')) return;
      grid.replaceChildren();
      for (const it of state.items) {
        const card = cards.get(it) || makeCard(it);
        paint(card, it);
        card.querySelector('canvas').style.filter = PhotoRender.densityFilter(it.density);
        card.querySelector('.name').textContent = it.name;
        card.querySelector('.fmt').textContent = label(it);
        card.classList.toggle('sel', it === state.sel);
        card.classList.toggle('editing', editing && it === state.sel);
        grid.appendChild(card);
      }
    }
    return {
      update, choose, step, cardCanvas, move, setEditing, toggleEditing, toggleThirds,
      editing: () => editing, visible: () => !grid.hidden,
    };
  }

  // ------------------------------------------------------------ keyboard

  // One key handler for every photo page. A page registers once; the handler acts for the page whose
  // active() is true. Keys: arrows pan 0.5 mm (Alt: 0.1 mm), Shift+←/→ tilt 0.5° (Alt: 0.1°), +/− zoom 10%
  // (Shift or Alt: 2%; Shift+wheel also zooms 5× slower), O turns the composition guide, digits 1-9 pick
  // a guide in single view (the same digit again: none; in the grid, 1 toggles thirds on the edited card),
  // Tab flips grid/single, T adds a text overlay, N adds a white sheet (Prints), Escape / [ / ] / PageUp / PageDown
  // switch view and photo.
  // With a text overlay selected in single view, arrows, +/−, Delete and Escape act on the overlay instead,
  // and digits 1-9 pick its font by the picker's order.
  //   register(name, {
  //     active()      the page's tab is showing
  //     item()        the selected photo, or null
  //     stage         the Stage (canvas, sizeMM, frontRect, turnComposition, overlayEditor)
  //     changed()     redraw and save after the photo changed
  //     grid?         photoGrid: pans on the grid card when one is on screen; Escape/[/] use it
  //     panTarget?(item)  canvas to pan on, when it is not the grid card (Collage: the selected sheet cell)
  //     escape?()     the page's own Escape; returns true when it handled the key (Collage: single view → sheet)
  //     sheet?()      N adds a blank white sheet (Prints only)
  //     guides?()     false while the stage is not on screen, so O is ignored (Collage sheet view)
  //   })
  const keys = (() => {
    const pages = new Map();
    // Direction vectors for the arrow keys (x right, y down).
    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const anyField = e => e.target.closest?.('input, textarea, select, [contenteditable]');
    // Range and checkbox inputs keep the photo keys; other inputs and text areas keep their own.
    const typing = e => !!e.target.closest?.('textarea, [contenteditable], input:not([type=range]):not([type=checkbox])');
    const current = () => [...pages.values()].find(p => p.active());

    // Overlay keys run first (capture) and stop the photo keys below.
    document.addEventListener('keydown', e => {
      const page = current(), item = page?.item();
      const editor = page?.stage.overlayEditor, o = editor?.selected();
      // The overlay's text box keeps its own keys, apart from digits (font) and Escape (back to the photo).
      const inTextBox = e.target.dataset?.field === 'text';
      if (e.metaKey || e.ctrlKey || (anyField(e) && !inTextBox)) return;
      // In grid view there is no single stage to edit overlays on.
      if (!o || page.grid?.cardCanvas(item)) return;
      if (inTextBox) {
        if (/^[1-9]$/.test(e.key) && !e.repeat && !e.altKey && !e.shiftKey && o.type === 'text') {
          const font = editor.fontChoices?.()[+e.key - 1];
          if (font && editor.setFont(font)) { e.preventDefault(); e.stopImmediatePropagation(); editor.changed(); }
        } else if (e.key === 'Escape') { e.target.blur(); e.preventDefault(); e.stopImmediatePropagation(); }
        return;
      }
      const dir = ARROWS[e.key];
      if (dir) {
        // Overlay arrows move 1 mm (Alt: 0.2 mm); o.x/o.y are fractions, so divide by the output size.
        const mm = PhotoEditor.outMM(item), step = e.altKey ? .2 : 1;
        o.x = Math.max(0, Math.min(1, o.x + dir[0] * step / mm.w));
        o.y = Math.max(0, Math.min(1, o.y + dir[1] * step / mm.h));
      } else if (['+', '=', '-', '_'].includes(e.key)) o.size = Math.max(3, Math.min(80, o.size * (e.key === '+' || e.key === '=' ? 1.1 : .9)));
      // Digits pick a font from the text picker's order while a text overlay is selected.
      else if (/^[1-9]$/.test(e.key) && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && o.type === 'text') {
        const font = editor.fontChoices?.()[+e.key - 1];
        if (!font || !editor.setFont(font)) return;
      }
      else if (e.key === 'Delete' || e.key === 'Backspace') { item.overlays = item.overlays.filter(x => x !== o); editor.select(null); }
      else if (e.key === 'Escape') editor.select(null);
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key !== 'Escape') editor.changed();
    }, true);

    document.addEventListener('keydown', e => {
      const page = current(); if (!page) return;
      const grid = page.grid, inDialog = !!e.target.closest?.('dialog');
      // Enter flips the edit lock on the selected photo; buttons and dialog fields keep their own Enter.
      if (e.key === 'Enter' && grid && !inDialog && !e.target.closest?.('button, a, [role=button]')
        && !e.metaKey && !e.ctrlKey && !e.altKey && !anyField(e)) {
        if (page.item()) { grid.toggleEditing(); e.preventDefault(); }
        return;
      }
      // Escape leaves editing first; otherwise the page's own Escape runs (Collage single view, grid view).
      if (e.key === 'Escape' && !inDialog && grid?.editing()) { grid.setEditing(false); e.preventDefault(); return; }
      if (e.key === 'Escape' && page.escape) { if (page.escape()) e.preventDefault(); return; }
      // Tab flips between grid and single view on pages that have both, unless a control has focus
      // (then Tab keeps moving through the sidebar).
      if (e.key === 'Tab' && grid && !inDialog && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
        && !anyField(e) && !e.target.closest?.('button, a, [role=button], summary')) {
        if (page.item()) { grid.choose(grid.visible() ? 'single' : 'grid'); e.preventDefault(); }
        return;
      }
      // N adds a blank white sheet on pages that offer one (Prints).
      if (e.key.toLowerCase() === 'n' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !anyField(e) && !inDialog) {
        if (page.sheet) { page.sheet(); e.preventDefault(); }
        return;
      }
      // T adds a text overlay; only in single view, where there is a stage to edit it on.
      if (e.key.toLowerCase() === 't' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !anyField(e)) {
        if (!grid?.visible() && page.item() && page.stage.overlayEditor?.addText) {
          page.stage.overlayEditor.addText(); e.preventDefault();
        }
        return;
      }
      const dir = ARROWS[e.key];
      const zoom = { '+': 1, '=': 1, '-': -1, '_': -1 }[e.key];
      if (dir || zoom) {
        if (e.metaKey || e.ctrlKey || typing(e)) return;
        const item = page.item();
        if (!item) return;
        // Browsing: arrows move the selection in the grid or the photo in single view; +/− does nothing.
        if (grid && !grid.editing()) {
          if (zoom) return;
          if (grid.visible()) grid.move(e.key);
          else grid.step(dir[0] || (dir[1] > 0 ? 1 : -1));
          e.preventDefault();
          return;
        }
        if (zoom) {
          if (!PhotoEditor.keyZoom(item, zoom, e.shiftKey || e.altKey)) return;
          e.preventDefault();
        } else {
          const step = e.altKey ? .1 : .5;
          if (e.shiftKey) {
            if (!dir[0]) return;
            item.tilt = PhotoEditor.clampTilt(item.tilt + dir[0] * step);
          } else {
            // Pan on what the user sees (the grid card or sheet cell), else on the stage; cssPerMM turns the mm step into CSS pixels.
            const stage = page.stage, target = page.panTarget?.(item) || page.grid?.cardCanvas(item) || stage.canvas;
            const cssPerMM = target.getBoundingClientRect().width / stage.sizeMM(item).w;
            PhotoEditor.pan(item, target, stage.frontRect, dir[0] * step * cssPerMM, dir[1] * step * cssPerMM);
          }
          e.preventDefault();
        }
        PhotoEditor.manual(item);
        page.changed();
        return;
      }
      if (e.key.toLowerCase() === 'o') {
        if (e.metaKey || e.ctrlKey || e.altKey || anyField(e)) return;
        if (page.stage.composition && (page.guides?.() ?? true)) { e.preventDefault(); page.stage.turnComposition(); }
        return;
      }
      // Digits pick a composition guide by its place in the picker; the same digit again clears it.
      // In single view only, where one photo fills the stage and the guide is visible.
      if (/^[1-9]$/.test(e.key) && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !anyField(e)) {
        if (grid?.visible()) {
          // Grid: only key 1, and only while the selected card is being edited; it shows rule of thirds.
          if (e.key === '1' && grid.editing()) { grid.toggleThirds(); e.preventDefault(); }
          return;
        }
        const values = page.stage.compositionKeys;
        if (!values?.length || page.guides?.() === false) return;
        const value = values[+e.key - 1]; if (!value) return;
        page.stage.setComposition(page.stage.composition === value ? '' : value);
        e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      if (!grid) return;
      if (e.key === 'Escape') grid.choose('grid');
      else if (e.key === ']' || e.key === 'PageDown') grid.step(1);
      else if (e.key === '[' || e.key === 'PageUp') grid.step(-1);
      else return;
      e.preventDefault();
    });

    return { register: (name, page) => pages.set(name, page) };
  })();

  return {
    mount, dropZone, stage, orientSeg, fillModeSeg, blurControls, adjustRow, guideChecks, saveActions,
    wireAdjust, syncAdjust, wireGuides, wireSave, renderQueue, photoGrid, photoCanvas, paintCached, stepBar, neighbour, tabs, keys,
  };
})();
