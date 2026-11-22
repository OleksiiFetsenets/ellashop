// Markup builders for the controls every photo page repeats. Pure string -> DocumentFragment:
// no editor, render or page imports; photo-control-wiring.js connects them.
// `p` is the page prefix ("prints", "canvas"): every id built here is `${p}-...`.

import { applyStrings } from './i18n.js';
import { icon } from './icons.js';

// Parse an HTML string into a DocumentFragment.
export const html = s => { const tpl = document.createElement('template'); tpl.innerHTML = s.trim(); return tpl.content; };

// ------------------------------------------------------------ markup

// Replace a placeholder element with built parts and translate them.
export function mount(placeholder, ...parts) {
  const box = document.createElement('div');
  box.append(...parts);
  applyStrings(box);
  placeholder.replaceWith(...box.childNodes);
}

// `p` is the page prefix ("prints", "canvas"): every id built below is `${p}-...`.
export function dropZone(p) {
  return html(`
    <label class="drop" id="${p}-drop">
      <input type="file" id="${p}-file" accept="image/*,.zip" multiple hidden>
      <strong data-i18n="page_drop_photos_here"></strong><br><span data-i18n="page_or_click_to_choose"></span>
    </label>
    <button class="ghost wide" data-incoming="${p}" data-i18n="page_load_from_incoming_folder"></button>
    <ul id="${p}-queue" class="queue"></ul>`);
}

// View bar (grid/single, prev/next), grid, preview canvas and hint inside a .stage element.
export function stage(p, hintId) {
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

export function orientSeg(p) {
  return html(`
    <h3 data-i18n="page_orientation"></h3>
    <div class="seg" id="${p}-orient">
      <button data-v="auto" class="on" data-i18n="page_auto"></button>
      <button data-v="portrait" data-i18n="page_portrait"></button>
      <button data-v="landscape" data-i18n="page_landscape"></button>
    </div>`);
}

// heading / labels override the title and the three button texts (Collage: "Selected cell", short labels).
export function fillModeSeg(p, { heading = 'page_fill', labels = ['page_crop_to_fill', 'page_fit_white_border', 'page_fit_blurred_border'] } = {}) {
  return html(`
    <h3 data-i18n="${heading}"></h3>
    <div class="seg" id="${p}-mode">
      <button data-v="fill" class="on" data-i18n="${labels[0]}"></button>
      <button data-v="fit" data-i18n="${labels[1]}"></button>
      <button data-v="blur" data-i18n="${labels[2]}"></button>
    </div>`);
}

// Hidden until the fill mode is 'blur' (Prints); Canvas always shows it ({ hidden: false }).
export function blurControls(p, { hidden = true } = {}) {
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
export function adjustRow(p, { heading = true, rotate = true, zoom = [1, 6] } = {}) {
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
export function guideChecks(p, { composition = true, measure = true, hiddenRow = false } = {}) {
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
export function saveActions(p, { one, all = 'page_save_all', announce = false }) {
  return html(`
    <div class="actions">
      <button id="${p}-save-one" class="primary" data-i18n="${one}"></button>
      ${all ? `<button id="${p}-save-all" class="primary" data-i18n="${all}"></button>` : ''}
    </div>
    <p class="status" id="${p}-status"${announce ? ' role="status"' : ''}></p>`);
}
