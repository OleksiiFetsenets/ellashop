// Connects the built controls to the Photo Editor and the Render engine: adjust sliders, measurements
// and composition guides, and the save buttons with their status line.

import { t } from './i18n.js';
import { $, setStatus } from './dom.js';
import { PhotoEditor } from './photo-editor.js';
import { drawComposition, setSeg } from './ui.js';
import { PhotoRender } from './photo-render.js';
import { store } from './app-state.js';
import { fmtLabel } from './config.js';

// A page's format buttons: build them from the list, call onPick(button) on a click, and return sync(fmt)
// to mark the active one. Prints and Canvas differ only in what onPick changes.
export function formatBar(selector, list, onPick) {
  const bar = $(selector);
  bar.innerHTML = list.map(f => `<button data-id="${f.id}">${fmtLabel(f)}</button>`).join('');
  bar.addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) onPick(b); });
  return fmt => bar.querySelectorAll('button[data-id]').forEach(b => b.classList.toggle('on', !!fmt && b.dataset.id === fmt.id));
}

// ------------------------------------------------------------ wiring

// Rotate, reset, zoom and tilt sliders for the selected item. `changed` runs after every button edit,
// `redraw` after each slider step.
export function wireAdjust(p, { item, changed, redraw }) {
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
export function syncAdjust(p, it) {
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
export function wireGuides(p, stageView, key = p) {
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
export function wireSave(p, { item, items, save, msg, folder = () => '' }) {
  const st = $(`#${p}-status`);
  // One export run at a time: a second click while Save/Save all is still working is ignored,
  // so two loops cannot duplicate files or overwrite each other's status line.
  let saving = false;
  const once = async run => {
    if (saving) return;
    saving = true;
    try { await run(); } finally { saving = false; }
  };
  $(`#${p}-save-one`).addEventListener('click', () => once(async () => {
    const it = item(); if (!it) return;
    try { setStatus(st, t(msg.saving)); const path = await save(it); if (path) setStatus(st, t(msg.savedFile, path)); }
    catch (e) { setStatus(st, e.message, true); }
  }));
  $(`#${p}-save-all`)?.addEventListener('click', () => once(async () => {
    const list = items(); if (!list.length) return;
    try {
      const saved = await PhotoRender.exportAll(list, save, (i, n) => setStatus(st, t(msg.savingCount, i, n)));
      setStatus(st, t(msg.savedAll, saved.length, folder()));
    } catch (e) { setStatus(st, e.message, true); }
  }));
}
