// Drag cancel and save-button re-entry (app/static/js/photo-grid.js, photo-control-wiring.js).
// Fake elements only; the maths and the state changes under test never touch a real canvas.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { photoCanvas } = await import('../../app/static/js/photo-grid.js');
const { wireSave } = await import('../../app/static/js/photo-control-wiring.js');
const { PhotoRender } = await import('../../app/static/js/photo-render.js');

const fakeElement = () => {
  const handlers = {};
  return {
    textContent: '', classList: { toggle() {} }, hidden: false,
    addEventListener(type, fn) { handlers[type] = fn; },
    fire(type, event = {}) { handlers[type]?.(event); },
  };
};

const item = () => ({ img: { src: '/a.jpg', naturalWidth: 3000, naturalHeight: 2000 }, rot: 0, tilt: 0, zoom: 2,
  cx: .5, cy: .5, mode: 'fill', fmt: { w: 100, h: 150 } });

test('pointercancel after a drag settles the change instead of leaving it unsaved', () => {
  const canvas = fakeElement();
  canvas.width = 200; canvas.height = 300;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 150 });
  canvas.setPointerCapture = () => {};
  const it = item();
  let done = 0;
  photoCanvas(canvas, it, { onDone: () => { done++; } });
  canvas.fire('pointerdown', { clientX: 10, clientY: 10, pointerId: 1 });
  canvas.fire('pointermove', { clientX: 30, clientY: 20 });
  canvas.fire('pointercancel', {});
  assert.equal(done, 1);
  assert.notEqual(it.cx, .5);
});

test('a second Save all click while the first runs starts no second export', async () => {
  const status = fakeElement(), one = fakeElement(), all = fakeElement();
  const elements = { '#p-status': status, '#p-save-one': one, '#p-save-all': all };
  globalThis.document = { ...globalThis.document, querySelector: sel => elements[sel] || null };

  const releases = [];
  const save = () => { const p = []; releases.push(p); return new Promise(resolve => p.push(resolve)); };
  const exported = [];
  const original = PhotoRender.exportAll;
  PhotoRender.exportAll = async (list, save) => {
    const saved = [];
    for (const entry of list) saved.push(await save(entry));
    exported.push(saved.length);
    return saved;
  };
  try {
    wireSave('p', { item: item, items: () => [1, 2], save, msg: {}, folder: () => 'folder' });
    all.fire('click');
    all.fire('click');
    assert.equal(releases.length, 1, 'only the first click starts an export');
    releases[0][0]('a.jpg');
    await new Promise(r => setTimeout(r, 0));
    assert.equal(releases.length, 2, 'the first export continues to its second item');
    releases[1][0]('b.jpg');
    await new Promise(r => setTimeout(r, 0));
    assert.deepEqual(exported, [2]);
  } finally {
    PhotoRender.exportAll = original;
  }
});
