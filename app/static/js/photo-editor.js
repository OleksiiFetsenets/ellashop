// Shared photo editor: crop, fit, zoom, pan, rotate, coordinates, overlays and history for one item.
// Pages (Prints, Canvas, Passport, Collage) call this instead of keeping their own copies.
// Loaded by index.html after assets.js, ui.js, editor.js and tabs.js.
//
// Moved here from (the old copies are gone):
//   PhotoEditor.srcDims / outMM / placement      ← render.js srcDims / outMM / placement
//   PhotoEditor.rotatedFace                      ← prints.js rotatedFace
//   PhotoEditor.rotate / clampTilt / setTilt     ← prints.js #rot-l/#rot-r handlers, tabs.js clampTilt
//   PhotoEditor.clampZoom / setZoom / wheelZoom / keyZoom  ← tabs.js clampZoom, prints.js #zoom, ui.js Preview wheel
//   PhotoEditor.pan                              ← ui.js panOnCanvas
//   PhotoEditor.setMode / reset                  ← prints.js #mode and #reset handlers
//   PhotoEditor.smartPlace                       ← prints.js autoPlace
//   PhotoEditor.detectFaces                      ← prints.js runFaceQueue (request + scaling only)
//   PhotoEditor.drawFaces                        ← prints.js faceOverlay (checkbox lookup removed)
//   PhotoEditor.passportRule                     ← passport.js Stage overlay (guides), ppAutoAlign (align), cutoutCrown (crownFromCutout)
//   PhotoEditor.newItem                          ← tabs.js newItem
//   PhotoEditor.Stage                            ← ui.js Preview
//   PhotoEditor.attachOverlays                   ← editor.js textAndStickers (as used by prints.js)
//   PhotoEditor.History                          ← history.js recordHistory / commitHistory / undo / redo

import { PASSPORT } from './config.js';
import { t } from './i18n.js';
import { PhotoRender } from './photo-render.js';
import { drawComposition, drawMeasurements } from './ui.js';
import { textAndStickers } from './editor.js';

export const PhotoEditor = (() => {
  // ------------------------------------------------------------ coordinates

  // Source size after the 90° rotation steps.
  function srcDims(item) {
    const { naturalWidth: w, naturalHeight: h } = item.img;
    return item.rot % 180 ? { w: h, h: w } : { w, h };
  }

  // Output size in mm for an item (format + orientation).
  function outMM(item) {
    let { w, h } = item.fmt;
    if (w !== h) {
      let o = item.orient;
      if (o === 'auto') { const d = srcDims(item); o = d.h >= d.w ? 'portrait' : 'landscape'; }
      if (o === 'landscape') [w, h] = [h, w];
    }
    return { w, h };
  }

  // Frame for drawOverlays: the photo's rectangle plus mmToPx (canvas px per mm of output width).
  function overlayFrame(item, front) {
    return { ...front, mmToPx: front.w / outMM(item).w };
  }

  // Scale (output px per source px) and clamp the crop centre.
  function placement(item, W, H) {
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
  function rotatedFace(face, item) {
    const w = item.img.naturalWidth, h = item.img.naturalHeight;
    const { x, y, w: fw, h: fh } = face;
    if (item.rot === 90) return { x: h - y - fh, y: x, w: fh, h: fw };
    if (item.rot === 180) return { x: w - x - fw, y: h - y - fh, w: fw, h: fh };
    if (item.rot === 270) return { x: y, y: w - x - fw, w: fh, h: fw };
    return face;
  }

  // ------------------------------------------------------------ item

  // Default edit state for a photo; `extra` overrides. Passport and measured custom formats start without an overlays list.
  function newItem(img, name, extra) {
    const overlayDefault = (PASSPORT.includes(extra?.fmt) || (extra?.fmt?.custom && extra.fmt.measure)) ? {} : { overlays: [] };
    return { img, name, rot: 0, tilt: 0, zoom: 1, cx: 0.5, cy: 0.5, orient: 'auto', mode: 'fill', bg: '#ffffff', density: 0, ...overlayDefault, ...extra };
  }

  // A manual edit cancels smart placement for this item.
  function manual(item) { item.auto = ''; item.smartPending = false; }

  // ------------------------------------------------------------ rotate

  // Tilt is limited to +/-20 degrees (straightening, not rotation).
  const clampTilt = tilt => Math.min(20, Math.max(-20, tilt));
  function setTilt(item, tilt) { item.tilt = clampTilt(tilt); }

  // Turn by a multiple of 90° (+90 right, -90 left); smart-placed items are placed again.
  function rotate(item, degrees) {
    item.rot = ((item.rot + degrees) % 360 + 360) % 360;
    if (item.auto) smartPlace(item);
  }

  // ------------------------------------------------------------ zoom / fit / crop

  // Passport photos zoom 0.3–15 (close-up selfies shrink, distant faces grow); others 1–6.
  const clampZoom = (item, z) => item.free ? Math.min(15, Math.max(.3, z)) : Math.min(6, Math.max(1, z));
  const canZoom = item => item.mode !== 'fit' && item.mode !== 'blur';

  function setZoom(item, zoom) { item.zoom = clampZoom(item, zoom); manual(item); }
  // Mouse wheel step from a wheel event; Shift zooms 5× slower. Returns false when the current mode has no zoom.
  function wheelZoom(item, e) {
    if (!canZoom(item)) return false;
    // Shift+wheel arrives as horizontal scroll on some systems (macOS), so take deltaX when deltaY is 0.
    const delta = e.shiftKey ? e.deltaY || e.deltaX : e.deltaY;
    // Exponential so equal wheel travel gives an equal zoom ratio; 0.0015 (Shift: 0.0003) per wheel delta unit.
    item.zoom = clampZoom(item, item.zoom * Math.exp(-delta * (e.shiftKey ? 0.0003 : 0.0015)));
    manual(item);
    return true;
  }
  // +/− key step: dir 1 in, -1 out; 10%, or 2% when `fine` (Shift or Alt held). Returns false when the mode has no zoom.
  function keyZoom(item, dir, fine) {
    if (!canZoom(item)) return false;
    item.zoom = clampZoom(item, item.zoom * (fine ? 1.02 : 1.1) ** dir);
    manual(item);
    return true;
  }

  // 'fill' (crop), 'fit' (whole photo on background) or 'blur' (whole photo on blurred copy).
  function setMode(item, mode) { item.mode = mode; manual(item); }

  function reset(item) { Object.assign(item, { zoom: 1, cx: .5, cy: .5, tilt: 0 }); manual(item); }

  // ------------------------------------------------------------ pan

  // Move the photo by (dx, dy) CSS pixels as drawn on `canvas`, in screen directions even when tilted.
  // frontRect gives where the photo crop sits on the canvas.
  function pan(item, canvas, frontRect, dx, dy) {
    if (!canZoom(item)) return;
    const k = canvas.width / canvas.getBoundingClientRect().width;
    const front = frontRect(item, canvas.width, canvas.height), { s, d } = placement(item, front.w, front.h);
    // Undo the tilt so a screen-space drag maps onto the rotated source; k converts CSS px to canvas px.
    const a = -item.tilt * Math.PI / 180;
    item.cx -= (dx * Math.cos(a) - dy * Math.sin(a)) * k / s / d.w;
    item.cy -= (dx * Math.sin(a) + dy * Math.cos(a)) * k / s / d.h;
  }

  // ------------------------------------------------------------ smart placement (faces)

  // Always crop to fill, keeping every head in with a little room above and letting
  // legs/hands go off the edges. White borders (fit) only when the faces can't fit.
  function smartPlace(item, sizeMM = outMM) {
    const mm = sizeMM(item), W = mm.w, H = mm.h, d = srcDims(item);
    const s = Math.max(W / d.w, H / d.h);
    const windowW = W / s, windowH = H / s;
    // windowW/windowH: the part of the source (in source px) visible at zoom 1 in fill mode.
    const faces = (item.faces || []).map(f => rotatedFace(f, item));
    item.zoom = 1; item.cx = item.cy = .5; item.mode = 'fill';
    if (faces.length) {
      // Whole head: hair above the detected face box, chin/neck below, ears to the sides.
      const left = Math.max(0, Math.min(...faces.map(f => f.x - .3 * f.w)));
      const right = Math.min(d.w, Math.max(...faces.map(f => f.x + 1.3 * f.w)));
      const top = Math.max(0, Math.min(...faces.map(f => f.y - .6 * f.h)));
      const bottom = Math.min(d.h, Math.max(...faces.map(f => f.y + 1.4 * f.h)));
      if (right - left > windowW || bottom - top > windowH) {
        // Whole head on white borders rather than a blurred fill: blur stays a manual choice.
        item.mode = 'fit'; item.auto = "fit: faces don't fit";
      } else {
        item.auto = 'faces';
        item.cx = (left + right) / 2 / d.w;
        // Heads near the top: leave 8% of the frame above the highest head, crop the rest below.
        const headroom = Math.min(.08 * windowH, windowH - (bottom - top));
        item.cy = (top - headroom + windowH / 2) / d.h;
      }
    // No faces: centre horizontally and sit slightly above middle (.45) to favour the upper body.
    } else { item.auto = 'centre'; item.cy = .45; }
    placement(item, W, H);
  }

  // Ask the server for faces; returns boxes in original-photo pixels. `image` is the photo to detect on
  // (Passport passes its untouched original, not the cut-out shown in item.img).
  async function detectFaces(item, image = null) {
    const res = await fetch('/api/faces', { method: 'POST', body: image || await (await fetch(item.img.src)).blob() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || t('prints_face_detection_failed'));
    // The server may downscale before detecting; scale the boxes back to the full photo.
    const kx = item.img.naturalWidth / data.width, ky = item.img.naturalHeight / data.height;
    return data.faces.map(f => ({ ...f, x: f.x * kx, y: f.y * ky, w: f.w * kx, h: f.h * ky,
      eyes: f.eyes?.map(([x, y]) => [x * kx, y * ky]) }));
  }

  // ------------------------------------------------------------ passport rule

  // The rules of one passport preset (crown and chin bands in mm from the top of the photo): the guide
  // overlay for the Stage, face alignment, and the exact crown measured from a cut-out.
  // `face` is {x, y, w, h, eyes: [[x, y], [x, y]]} in source pixels.
  function passportRule(preset) {
    const p = preset;
    return {
      // Head bands and a centre line over the preview (Stage overlay).
      guides(ctx, item, pxPerMM) {
        const W = ctx.canvas.width;
        const band = ([a, b], label) => {
          ctx.fillStyle = 'rgba(47,111,223,.16)';
          ctx.fillRect(0, a * pxPerMM, W, (b - a) * pxPerMM);
          ctx.strokeStyle = 'rgba(47,111,223,.9)'; ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(0, (a + b) / 2 * pxPerMM); ctx.lineTo(W, (a + b) / 2 * pxPerMM); ctx.stroke();
          ctx.fillStyle = 'rgba(47,111,223,1)';
          ctx.fillText(label, 6 * devicePixelRatio, b * pxPerMM - 4 * devicePixelRatio);
        };
        ctx.save();
        ctx.lineWidth = devicePixelRatio;
        ctx.font = `${11 * devicePixelRatio}px -apple-system, sans-serif`;
        band(p.crown, t(p.measure === 'hairline' ? 'passport_hairline' : 'passport_top_of_head'));
        band(p.chin, t('passport_chin'));
        ctx.setLineDash([6 * devicePixelRatio, 6 * devicePixelRatio]);
        ctx.strokeStyle = 'rgba(47,111,223,.7)';
        ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, ctx.canvas.height); ctx.stroke();
        ctx.restore();
      },

      // Zoom and centre so the head spans the guide bands: top of head in the crown band, chin in the
      // chin band, face centred. The face box runs brow→just below the chin; hair adds ~40% above. Tilt is left to the
      // operator: YuNet's eye points are off by up to ±4°, too coarse to straighten a head.
      // `crownY` is the exact top of the head from crownFromCutout (source px), or null to estimate it.
      align(item, f, crownY) {
        const d = srcDims(item), mid = ([a, b]) => (a + b) / 2;
        const [[rx], [lx]] = f.eyes;
        // Face box: top ≈ upper forehead, bottom ≈ chin + 0.1h. Crown (hair top) ≈ 0.4h above the box,
        // hairline ≈ 0.1h above it; real chin ≈ 0.9h below the box top.
        // Crown: measured from the cut-out when the background is removed, else estimated (~0.4 face heights above the box).
        const topSrc = p.measure === 'hairline' ? f.y - .1 * f.h : (crownY ?? f.y - .4 * f.h), crownSrc = topSrc, headSrc = f.y + .9 * f.h - topSrc;
        const crownMM = mid(p.crown), headMM = mid(p.chin) - crownMM;
        const s0 = Math.max(p.w / d.w, p.h / d.h);
        item.mode = 'fill';
        item.zoom = clampZoom(item, headMM / (headSrc * s0));
        const s = s0 * item.zoom;
        item.cx = (rx + lx) / 2 / d.w;
        item.cy = (crownSrc - crownMM / s + p.h / (2 * s)) / d.h;
        placement(item, p.w, p.h);
        item.auto = 'face';
      },

      // Exact top of the head from the background-removed cut-out: the first row above the face where
      // the person's silhouette (alpha) starts, scanned across the middle of the face's width.
      // Null when there is no face; cached on `cache` ({crownKey, crownY}) per image.
      crownFromCutout(img, f, cache) {
        if (!f || !img?.naturalWidth) return null;
        if (cache.crownKey === img.src) return cache.crownY;
        const scale = Math.min(1, 600 / img.naturalWidth), w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h);
        const alpha = ctx.getImageData(0, 0, w, h).data;
        const x0 = Math.max(0, Math.round((f.x + f.w * .2) * scale)), x1 = Math.min(w - 1, Math.round((f.x + f.w * .8) * scale));
        let crown = null;
        for (let y = 0, yMax = Math.round(f.y * scale); y < yMax && crown === null; y++)
          for (let x = x0; x <= x1; x++) if (alpha[(y * w + x) * 4 + 3] > 128) { crown = y / scale; break; }
        cache.crownKey = img.src; cache.crownY = crown;
        return crown;
      },
    };
  }

  // Green boxes around detected faces (preview only).
  function drawFaces(ctx, item) {
    if (!item.faces?.length) return;
    const W = ctx.canvas.width, H = ctx.canvas.height, { s, d } = placement(item, W, H);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    ctx.translate(W / 2, H / 2); ctx.rotate(item.tilt * Math.PI / 180);
    ctx.scale(s, s); ctx.translate(-item.cx * d.w, -item.cy * d.h);
    ctx.strokeStyle = '#26c46a'; ctx.lineWidth = Math.max(1, devicePixelRatio) / s;
    for (const f of item.faces) {
      const box = rotatedFace(f, item);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ stage (interactive preview)

  // Drag to pan, drag a corner to tilt, wheel to zoom; fits inside its stage element.
  // Options: getItem, onChange(settled), overlay(ctx, item, pxPerMM), sizeMM, render, frontRect, frameDraw,
  // locked() (true = browsing, no drag/zoom), onActivate() (plain click on the photo); a page can
  // also assign them after construction (photoGrid does) since every event reads them fresh.
  class Stage {
    constructor(canvas, stage, { getItem, onChange, overlay, sizeMM = outMM, render = PhotoRender.renderItem, frontRect = (item, W, H) => ({ x: 0, y: 0, w: W, h: H }), frameDraw = false, locked = () => false, onActivate }) {
      Object.assign(this, { canvas, stage, getItem, onChange, overlay, sizeMM, render, frontRect, frameDraw, locked, onActivate });
      this.ctx = canvas.getContext('2d');
      let last = null, rotating = null, overlayDrag = null, press = null, moved = false;
      // Pointer is within 16 px of a corner handle (handles are drawn 10 px in from each corner).
      const corner = e => {
        const r = canvas.getBoundingClientRect();
        const x = e.clientX - r.left, y = e.clientY - r.top;
        return [[10, 10], [r.width - 10, 10], [10, r.height - 10], [r.width - 10, r.height - 10]]
          .some(([cx, cy]) => Math.hypot(x - cx, y - cy) <= 16);
      };
      // Angle of the pointer around the canvas centre, used for corner-drag tilting.
      const angle = e => {
        const r = canvas.getBoundingClientRect();
        return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2);
      };
      canvas.addEventListener('pointerdown', e => {
        const item = this.getItem(); if (!item) return;
        press = [e.clientX, e.clientY]; moved = false;
        if (this.locked()) return;
        last = [e.clientX, e.clientY];
        overlayDrag = this.overlayEditor?.pointerDown(e, item, this) || null;
        if (!overlayDrag && corner(e)) rotating = { tilt: item.tilt, angle: angle(e) };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointerup', () => {
        const click = press && !moved && !overlayDrag && !rotating;
        if (last) { if (overlayDrag) this.overlayEditor.changed(true); else this.onChange(true); }
        if (click && (last || this.locked())) this.onActivate?.();
        last = rotating = overlayDrag = press = null; this.overlayEditor?.clearGuides();
      });
      canvas.addEventListener('pointercancel', () => { last = rotating = overlayDrag = press = null; this.overlayEditor?.clearGuides(); });
      canvas.addEventListener('pointermove', e => {
        const item = this.getItem();
        if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 3) moved = true;
        if (!last) { canvas.style.cursor = this.locked() ? (item ? 'pointer' : 'default') : this.overlayEditor?.cursor(e, item, this) || (corner(e) && item ? 'alias' : 'grab'); return; }
        if (!item) return;
        if (overlayDrag) this.overlayEditor.pointerMove(e, overlayDrag, item, this);
        else if (rotating) {
          // Wrap the change into -PI..PI so crossing the +/-180 degree seam does not jump.
          let delta = angle(e) - rotating.angle;
          if (delta > Math.PI) delta -= 2 * Math.PI;
          if (delta < -Math.PI) delta += 2 * Math.PI;
          setTilt(item, rotating.tilt + delta * 180 / Math.PI);
        } else this.pan(item, e.clientX - last[0], e.clientY - last[1]);
        last = [e.clientX, e.clientY];
        this.redraw();
        if (overlayDrag) this.overlayEditor.changed(false); else this.onChange(false);
      });
      canvas.addEventListener('dblclick', e => this.overlayEditor?.doubleClick(e, this));
      canvas.addEventListener('wheel', e => {
        const item = this.getItem(); if (!item || this.locked() || !wheelZoom(item, e)) return;
        e.preventDefault();
        this.redraw(); this.onChange(true);
      }, { passive: false });
      new ResizeObserver(() => this.draw()).observe(stage);
    }
    // With frameDraw, coalesce redraws into one per animation frame (for expensive renders).
    redraw() {
      if (!this.frameDraw) return this.draw();
      if (this.framePending) return;
      this.framePending = true;
      requestAnimationFrame(() => { this.framePending = false; this.draw(); });
    }
    pan(item, dx, dy) { pan(item, this.canvas, this.frontRect, dx, dy); }
    draw() {
      const item = this.getItem();
      this.canvas.classList.toggle('show', !!item);
      if (!item) return;
      const mm = this.sizeMM(item);
      const r = this.stage.getBoundingClientRect();
      const cs = getComputedStyle(this.stage); // padding leaves room for the passport tab bar
      // Fit the item's aspect ratio into the stage minus margins; canvas pixels = CSS size * devicePixelRatio.
      const maxW = r.width - 48, maxH = r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 8;
      const scale = Math.min(maxW / mm.w, maxH / mm.h);
      const cw = Math.max(50, mm.w * scale), ch = Math.max(50, mm.h * scale);
      const k = devicePixelRatio;
      this.canvas.style.width = cw + 'px'; this.canvas.style.height = ch + 'px';
      this.canvas.width = Math.round(cw * k); this.canvas.height = Math.round(ch * k);
      this.canvas.style.filter = PhotoRender.densityFilter(item.density);
      this.render(this.ctx, item, this.canvas.width, this.canvas.height);
      if (this.showMeasure) drawMeasurements(this.ctx, mm, this.canvas.width / mm.w);  // under the guides
      if (this.composition) drawComposition(this.ctx, this.frontRect(item, this.canvas.width, this.canvas.height), this.composition, this.compositionTurn || 0);
      if (this.overlay) this.overlay(this.ctx, item, this.canvas.width / mm.w);
      this.overlayEditor?.drawSelection(this.ctx, item, this);
      // Ink round handles in the four corners: drag one to tilt the photo.
      this.ctx.save();
      this.ctx.fillStyle = '#141414';
      this.ctx.strokeStyle = '#fff';
      this.ctx.lineWidth = 2 * k;
      for (const x of [10 * k, this.canvas.width - 10 * k]) for (const y of [10 * k, this.canvas.height - 10 * k]) {
        this.ctx.beginPath(); this.ctx.arc(x, y, 5 * k, 0, 2 * Math.PI);
        this.ctx.fill(); this.ctx.stroke();
      }
      this.ctx.restore();
    }
  }

  // ------------------------------------------------------------ overlays (text & stickers)

  // Attach the text/sticker editor panel to a stage. `state` has items/sel/item like prints.
  function attachOverlays(panel, state, refresh, stage) {
    stage.overlayEditor = textAndStickers(panel, state, refresh, stage);
    return stage.overlayEditor;
  }

  // ------------------------------------------------------------ history (undo / redo)

  // Undo/redo over settled states. A step is recorded `delay` ms after the last change, so a drag,
  // a slider move or a burst of typing is one step. getState() returns JSON-able state;
  // applyState(state) rebuilds it (may be async); busy() pauses recording; onChange() updates buttons.
  class History {
    constructor({ getState, applyState, busy = () => false, onChange = () => {}, limit = 60, delay = 350 }) {
      Object.assign(this, { getState, applyState, busy, onChange, limit, delay });
      this.past = []; this.future = []; this.current = null; this.timer = 0; this.restoring = false;
    }
    // restoring is true while an undo/redo is being applied, so the changes it makes are not recorded as new steps.
    snapshot() { return JSON.stringify(this.getState()); }
    record() {
      if (this.busy() || this.restoring) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.commit(), this.delay);
    }
    commit() {
      clearTimeout(this.timer); this.timer = 0;
      if (this.busy() || this.restoring) return;
      const now = this.snapshot();
      if (now === this.current) return;
      if (this.current !== null) { this.past.push(this.current); if (this.past.length > this.limit) this.past.shift(); }
      this.future = []; this.current = now;
      this.onChange();
    }
    reset() {
      clearTimeout(this.timer); this.timer = 0;
      this.past = []; this.future = []; this.current = this.snapshot();
      this.onChange();
    }
    async apply(json) {
      this.restoring = true;
      try { await this.applyState(JSON.parse(json)); }
      finally {
        this.current = this.snapshot();
        this.restoring = false;
        clearTimeout(this.timer); this.timer = 0;
        this.onChange();
      }
    }
    async undo() {
      if (this.timer) this.commit();
      if (!this.past.length || this.restoring) return;
      this.future.push(this.current);
      await this.apply(this.past.pop());
    }
    async redo() {
      if (!this.future.length || this.restoring) return;
      this.past.push(this.current);
      await this.apply(this.future.pop());
    }
    get canUndo() { return !!this.past.length || !!this.timer; }
    get canRedo() { return !!this.future.length; }
  }

  return {
    srcDims, outMM, overlayFrame, placement, rotatedFace, newItem,
    manual, clampTilt, setTilt, rotate,
    clampZoom, canZoom, setZoom, wheelZoom, keyZoom, setMode, reset,
    pan, smartPlace, detectFaces, drawFaces, passportRule,
    Stage, attachOverlays, History,
  };
})();
