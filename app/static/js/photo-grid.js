// The photo list, grid and single views, cached painting and small-canvas interaction, tab strips and
// the prev/next counter. Shared by Prints, Canvas, Passport and Collage.

import { t } from './i18n.js';
import { $ } from './dom.js';
import { PhotoEditor } from './photo-editor.js';
import { PhotoRender } from './photo-render.js';
import { assetVersion } from './assets.js';
import { gridTarget } from './grid-nav.js';
import { icon } from './icons.js';
import { drawComposition } from './ui.js';

// ------------------------------------------------------------ photo list and grid

// One row of a photo list: thumbnail, name, label, remove button. Shared by the Prints/Canvas queue and
// the Collage photo pool, which only add their own click and drag behaviour.
export function queueRow({ src, name, fmt, removeTitle, selected = false, used = false }) {
  const li = document.createElement('li');
  li.className = `${selected ? 'sel' : ''}${used ? ' used' : ''}`.trim();
  li.innerHTML = `<img src="${src}"><div class="meta"><div class="name"></div><div class="fmt"></div></div><button class="del" title="${removeTitle}">${icon('close')}</button>`;
  li.querySelector('.name').textContent = name;
  li.querySelector('.fmt').textContent = fmt;
  return li;
}

// Left-side photo list: thumbnail, name, label, remove button.
export function renderQueue(state, q, refresh, label) {
  q.innerHTML = '';
  state.items.forEach(it => {
    const li = queueRow({ src: it.img.src, name: it.name, fmt: label(it), removeTitle: t('prints_remove'), selected: it === state.sel });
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
export function neighbour(list, sel, delta) { return list[list.indexOf(sel) + delta] || null; }

// Prev / Next buttons and "n / total" counter of a view bar: shown in single view only.
export function stepBar(bar, list, sel, single) {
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
export function paintCached(canvas, item, mm, W, H, render, extraKey = '') {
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
export function photoCanvas(canvas, item, { frontRect = (it, W, H) => ({ x: 0, y: 0, w: W, h: H }), onSelect, onMove, onDone, locked = () => false }) {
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
  canvas.addEventListener('pointercancel', () => { last = null; if (moved) onDone?.(); });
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
export function tabs(container, list, { cls, label, state, active, onPick, onClose, closeTitle }) {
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
export function photoGrid(state, stageEl, grid, bar, hint, label, sizeMM, render, refresh, kind, save) {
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
    // The flag is also cleared on the next task, for browsers that suppress the click after a drag:
    // otherwise that suppressed click would leave the flag set and swallow the user's next click.
    const finishDrag = () => {
      refresh();
      setTimeout(() => { dragged = false; }, 0);
    };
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
      onDone: finishDrag,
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
