// Where a photo sits on its print: source size after rotation, output size in mm, the crop window's
// scale and centre. Pure functions over an item; no DOM, no page state. The editor, the render engine
// and the pages all need these, and keeping them here lets the render engine stop importing the editor.

import { CANVAS_BLEED } from './config.js';

// Source size after the 90° rotation steps.
export function srcDims(item) {
  const { naturalWidth: w, naturalHeight: h } = item.img;
  return item.rot % 180 ? { w: h, h: w } : { w, h };
}

// Output size in mm for an item (format + orientation).
export function outMM(item) {
  let { w, h } = item.fmt;
  if (w !== h) {
    let o = item.orient;
    if (o === 'auto') { const d = srcDims(item); o = d.h >= d.w ? 'portrait' : 'landscape'; }
    if (o === 'landscape') [w, h] = [h, w];
  }
  return { w, h };
}

// Canvas photo area in mm: the chosen front size plus CANVAS_BLEED total (split evenly on the four sides).
export function canvasFrontMM(item) {
  const front = outMM(item);
  return { w: front.w + CANVAS_BLEED, h: front.h + CANVAS_BLEED };
}

// Whole canvas print in mm: the bleed front plus the wrap on every side (item.wrap is cm per side).
export function canvasMM(item) {
  const front = canvasFrontMM(item);
  return { w: front.w + item.wrap * 20, h: front.h + item.wrap * 20 };
}

// Where the front (the photo area including bleed) sits inside a W×H drawing.
export function canvasFront(item, W, H) {
  const outer = canvasMM(item), front = canvasFrontMM(item);
  const w = W * front.w / outer.w, h = H * front.h / outer.h;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

// Frame for drawOverlays: the photo's rectangle plus mmToPx (canvas px per mm of output width).
// `mm` overrides the physical photo width (Canvas passes its bleed front so text keeps its real size).
export function overlayFrame(item, front, mm = outMM(item)) {
  return { ...front, mmToPx: front.w / mm.w };
}

// Scale (output px per source px) and clamp the crop centre.
export function placement(item, W, H) {
  const d = srcDims(item);
  const fit = item.mode === 'fit' || item.mode === 'blur';
  const s = (fit ? Math.min(W / d.w, H / d.h) : Math.max(W / d.w, H / d.h) * item.zoom);
  // cx/cy are the crop centre as fractions of the rotated source.
  const vw = W / s / d.w, vh = H / s / d.h; // visible fraction of the source
  // Keep the visible window inside the photo; if it is larger than the photo, centre it.
  const clamp = (c, v) => (v >= 1 ? 0.5 : Math.min(1 - v / 2, Math.max(v / 2, c)));
  if (fit) { item.cx = item.cy = 0.5; }
  else if (item.free) { /* passport: may move past the photo edge; bg colour fills the gap */ }
  else { item.cx = clamp(item.cx, vw); item.cy = clamp(item.cy, vh); }
  return { s, d };
}

// Map a box in original-photo pixels into the rotated source used by the crop.
export function rotatedFace(face, item) {
  const w = item.img.naturalWidth, h = item.img.naturalHeight;
  const { x, y, w: fw, h: fh } = face;
  if (item.rot === 90) return { x: h - y - fh, y: x, w: fh, h: fw };
  if (item.rot === 180) return { x: w - x - fw, y: h - y - fh, w: fw, h: fh };
  if (item.rot === 270) return { x: y, y: w - x - fw, w: fh, h: fw };
  return face;
}
