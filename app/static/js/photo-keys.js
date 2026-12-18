// The one document-level keyboard handler for every photo page (arrows, zoom, tilt, guides, digits,
// view switching, text overlay keys). Pages register once through register(name, page).

import { PhotoEditor } from './photo-editor.js';

// ------------------------------------------------------------ keyboard

// One key handler for every photo page. A page registers once; the handler acts for the page whose
// active() is true.
// Modifier rule: Alt is the only precision key (fine pan, fine zoom, slow wheel, magnet off); Shift only
// selects a second verb on the same key (Shift+←/→ tilt, Shift+↑/↓ font), never a step size.
// Keys: arrows pan 0.5 mm (Alt: 0.1 mm), Shift+←/→ tilt 0.5° (Alt: 0.1°), +/− zoom 10% (Alt: 2%),
// O turns the composition guide, digits 1-9 pick a guide in single view (the same digit again: none;
// in the grid, 1 toggles thirds on the edited card), Tab flips grid/single, T adds a text overlay,
// N adds a white sheet (Prints), Escape / [ / ] / PageUp / PageDown switch view and photo.
// With a text overlay selected in single view, arrows, +/−, Delete and Escape act on the overlay instead,
// and Shift+↑/↓ steps its font through the picker (works in the text box too, so digits stay typed).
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
export const keys = (() => {
  const pages = new Map();
  // Direction vectors for the arrow keys (x right, y down).
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const anyField = e => e.target.closest?.('input, textarea, select, [contenteditable]');
  // Zoom step from "+"/"-": read the physical key when it is known, because macOS Option (our precision
  // key) turns "+"/"=" into "≠" before the event arrives. Numpad +/− included.
  const ZOOM_CODES = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1 };
  const zoomStep = e => ZOOM_CODES[e.code] || { '+': 1, '=': 1, '-': -1, '_': -1 }[e.key] || 0;
  // Range and checkbox inputs keep the photo keys; other inputs and text areas keep their own.
  // Alt+photo keys still work from a number box (e.g. Passport's Right/Down), where Alt has no typing action.
  const typing = e => {
    const el = e.target.closest?.('textarea, [contenteditable], input:not([type=range]):not([type=checkbox])');
    return !!el && !(e.altKey && el.matches?.('input[type=number]'));
  };
  // A control focused by keyboard (Tab) keeps Enter for itself; one left focused by a mouse click does not.
  const keyboardControl = e => {
    const el = e.target.closest?.('button, a, [role=button]');
    return !!el && el.matches?.(':focus-visible');
  };
  // Mouse clicks leave a button focused; drop that focus so the next Enter/photo keys act on the photo.
  // Keyboard (Tab) focus is kept, so Enter still activates a control reached by keyboard.
  document.addEventListener('click', e => {
    if (!e.detail) return;
    e.target.closest?.('button, a, [role=button]')?.blur();
  }, true);
  const current = () => [...pages.values()].find(p => p.active());

  // Overlay keys run first (capture) and stop the photo keys below.
  document.addEventListener('keydown', e => {
    const page = current(), item = page?.item();
    const editor = page?.stage.overlayEditor, o = editor?.selected();
    // The overlay's text box keeps its own keys, apart from Shift+↑/↓ (font) and Escape (back to the photo).
    const inTextBox = e.target.dataset?.field === 'text';
    if (e.metaKey || e.ctrlKey || (anyField(e) && !inTextBox)) return;
    // In grid view there is no single stage to edit overlays on.
    if (!o || page.grid?.cardCanvas(item)) return;
    // Shift+↑/↓ steps through the fonts, wrapping at both ends; it works in the text box too, so
    // digits and every other key stay free for typing.
    const stepFont = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (e.shiftKey && stepFont && !e.altKey) {
      if (editor.cycleFont?.(stepFont)) { e.preventDefault(); e.stopImmediatePropagation(); editor.changed(); }
      return;
    }
    if (inTextBox) {
      if (e.key === 'Escape') { e.target.blur(); e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    const dir = ARROWS[e.key];
    if (dir) {
      // Overlay arrows move 1 mm (Alt: 0.2 mm); o.x/o.y are fractions, so divide by the output size.
      const mm = PhotoEditor.outMM(item), step = e.altKey ? .2 : 1;
      o.x = Math.max(0, Math.min(1, o.x + dir[0] * step / mm.w));
      o.y = Math.max(0, Math.min(1, o.y + dir[1] * step / mm.h));
    // Text size steps 10% (Alt: 2%), the same precision rule and physical-key reading as the photo zoom.
    } else if (zoomStep(e)) {
      o.size = Math.max(3, Math.min(80, o.size * (e.altKey ? 1.02 : 1.1) ** zoomStep(e)));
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
    // Enter flips the edit lock on the selected photo; keyboard-focused buttons and dialog fields keep their own Enter.
    if (e.key === 'Enter' && grid && !inDialog && !keyboardControl(e)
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
    const zoom = zoomStep(e);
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
        // Alt is the precision key everywhere; Shift never changes a step size, so "+" equals
        // Shift+"=" on a US keyboard still zooms 10%.
        if (!PhotoEditor.keyZoom(item, zoom, e.altKey)) return;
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
