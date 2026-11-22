// The one render cache key (app/static/js/photo-render.js): every field that changes the pixels is in it,
// and caller-specific parts (size, page) come through `extra`.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { PhotoRender } = await import('../../app/static/js/photo-render.js');

const item = (extra = {}) => ({ img: { src: '/a.jpg' }, rot: 0, tilt: 0, zoom: 1, cx: .5, cy: .5, mode: 'fill',
  bg: '#ffffff', blur: 'motion', strength: 50, wrap: 0, marks: false, overlays: [], ...extra });

test('renderKey changes for every field that changes the pixels', () => {
  const base = PhotoRender.renderKey(item());
  for (const change of [{ zoom: 1.2 }, { cx: .6 }, { cy: .4 }, { rot: 90 }, { tilt: 3 }, { mode: 'fit' },
    { bg: '#000000' }, { blur: 'gaussian' }, { strength: 10 }, { wrap: 5 }, { marks: true }]) {
    assert.notEqual(PhotoRender.renderKey(item(change)), base, JSON.stringify(change));
  }
});

test('renderKey is stable and ignores fields that do not change the photo pixels', () => {
  assert.equal(PhotoRender.renderKey(item()), PhotoRender.renderKey(item()));
  // Overlays and loaded assets are appended by the preview cache, not by this key.
  assert.equal(PhotoRender.renderKey(item({ overlays: [{ id: 'o1' }] })), PhotoRender.renderKey(item()));
  assert.equal(PhotoRender.renderKey(item({ name: 'renamed.jpg', density: 2 })), PhotoRender.renderKey(item()));
});

test('renderKey extra separates callers and sizes', () => {
  assert.notEqual(PhotoRender.renderKey(item(), ['prints', 100, 150]), PhotoRender.renderKey(item(), ['prints', 150, 100]));
  assert.notEqual(PhotoRender.renderKey(item(), ['prints']), PhotoRender.renderKey(item(), ['canvas']));
});
