// Restoring saved items keeps only known fields, so a corrupt or hand-edited state file cannot inject
// properties into a live item.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { ITEM_FIELDS, STATE_VERSION, itemState, savedItem, savedState } = await import('../../app/static/js/app-state.js');

test('savedItem keeps every editable field and drops unknown keys', () => {
  // JSON.parse, not an object literal: only a real own "__proto__" key tests the prototype guard.
  const saved = { file: 'a.jpg', name: 'A', zoom: 1.2, cx: .4, cy: .6, overlays: [], evil: 'x',
    ...JSON.parse('{"__proto__":"y"}'), img: 'not-an-image', wrapCache: {} };
  const out = savedItem(saved);
  assert.equal(out.evil, undefined);
  assert.equal(out.img, undefined);
  assert.equal(out.wrapCache, undefined);
  assert.equal(Object.hasOwn(out, '__proto__'), false);
  assert.equal({}.polluted, undefined);
  assert.equal(out.file, 'a.jpg');
  assert.equal(out.zoom, 1.2);
  assert.deepEqual(out.overlays, []);
});

test('savedItem of missing or empty input is empty, never throws', () => {
  assert.deepEqual(savedItem(undefined), {});
  assert.deepEqual(savedItem(null), {});
  assert.deepEqual(savedItem({}), {});
});

test('itemState keeps the same fields it can restore', () => {
  const item = { img: {}, wrapCache: {}, file: 'a.jpg', name: 'A', zoom: 1, fmt: { id: '10x15' }, overlays: [] };
  const saved = itemState(item);
  assert.equal(saved.fmt, '10x15');
  for (const key of Object.keys(saved)) {
    if (key === 'fmt') continue;
    assert.ok(ITEM_FIELDS.includes(key), `${key} is restorable`);
  }
});

test('savedItem drops values of the wrong type', () => {
  const out = savedItem({ file: 7, zoom: '2', cx: NaN, cy: .3, rot: Infinity, marks: 'yes', overlays: {}, faces: null });
  assert.equal(out.file, undefined);
  assert.equal(out.zoom, undefined);
  assert.equal(out.cx, undefined);
  assert.equal(out.rot, undefined);
  assert.equal(out.marks, undefined);
  assert.equal(out.overlays, undefined);
  assert.equal(out.faces, undefined);
  assert.equal(out.cy, .3);
});

test('savedState accepts this and older versions and refuses a newer one', () => {
  assert.deepEqual(savedState({ version: STATE_VERSION, items: [] }), { version: STATE_VERSION, items: [] });
  assert.deepEqual(savedState({ items: [] }), { items: [] });
  assert.equal(savedState({ version: STATE_VERSION + 1, items: [] }), null);
  assert.equal(savedState(null), null);
});
