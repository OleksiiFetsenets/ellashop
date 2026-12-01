// Layers helpers (app/static/js/editor.js): pure ordering, labels and visibility for the overlay list.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { overlaysTopFirst, moveOverlay, moveOverlayTo, overlayLabel, toggleOverlayHidden } = await import('../../app/static/js/editor.js');

const overlay = (id, extra = {}) => ({ id, type: 'text', text: id, x: .5, y: .5, size: 10, ...extra });
const ids = list => list.map(o => o.id);

test('overlaysTopFirst: drawing order reversed, input untouched', () => {
  const list = [overlay('a'), overlay('b'), overlay('c')];
  const top = overlaysTopFirst(list);
  assert.deepEqual(ids(top), ['c', 'b', 'a']);
  assert.deepEqual(ids(list), ['a', 'b', 'c']);
  assert.notEqual(top, list);
  assert.equal(top[0], list[2]);                 // same objects, reversed view
  assert.deepEqual(overlaysTopFirst([]), []);
});

test('moveOverlayTo: drag lands on an exact drawing-order index', () => {
  const list = [overlay('a'), overlay('b'), overlay('c'), overlay('d')];
  assert.deepEqual(ids(moveOverlayTo(list, 'a', 3)), ['b', 'c', 'd', 'a']);   // bottom row dragged to the top
  assert.deepEqual(ids(moveOverlayTo(list, 'd', 0)), ['d', 'a', 'b', 'c']);   // top row dragged to the bottom
  assert.deepEqual(ids(moveOverlayTo(list, 'a', 2)), ['b', 'c', 'a', 'd']);
  assert.deepEqual(ids(moveOverlayTo(list, 'c', 0)), ['c', 'a', 'b', 'd']);
});

test('moveOverlayTo: clamps out-of-range, ignores an unknown id, never mutates', () => {
  const list = [overlay('a'), overlay('b'), overlay('c')];
  assert.deepEqual(ids(moveOverlayTo(list, 'a', 9)), ['b', 'c', 'a']);
  assert.deepEqual(ids(moveOverlayTo(list, 'c', -4)), ['c', 'a', 'b']);
  assert.deepEqual(ids(moveOverlayTo(list, 'zz', 1)), ['a', 'b', 'c']);
  assert.deepEqual(ids(moveOverlayTo(list, 'b', 1)), ['a', 'b', 'c']);
  assert.deepEqual(ids(moveOverlayTo([], 'a', 0)), []);
  assert.deepEqual(ids(list), ['a', 'b', 'c'], 'the input array keeps its order');
  assert.notEqual(moveOverlayTo(list, 'b', 1), list);
});

test('moveOverlay: up and down move one step', () => {
  const list = [overlay('a'), overlay('b'), overlay('c'), overlay('d')];
  assert.deepEqual(ids(moveOverlay(list, 'b', 'up')), ['a', 'c', 'b', 'd']);
  assert.deepEqual(ids(moveOverlay(list, 'c', 'down')), ['a', 'c', 'b', 'd']);
  assert.deepEqual(ids(moveOverlay(list, 'a', 'up')), ['b', 'a', 'c', 'd']);
  assert.deepEqual(ids(moveOverlay(list, 'd', 'down')), ['a', 'b', 'd', 'c']);
});

test('moveOverlay: top and bottom move to the ends', () => {
  const list = [overlay('a'), overlay('b'), overlay('c'), overlay('d')];
  assert.deepEqual(ids(moveOverlay(list, 'a', 'top')), ['b', 'c', 'd', 'a']);
  assert.deepEqual(ids(moveOverlay(list, 'b', 'top')), ['a', 'c', 'd', 'b']);
  assert.deepEqual(ids(moveOverlay(list, 'd', 'bottom')), ['d', 'a', 'b', 'c']);
  assert.deepEqual(ids(moveOverlay(list, 'c', 'bottom')), ['c', 'a', 'b', 'd']);
});

test('moveOverlay: no-op at both ends and already at an end returns a copy', () => {
  const list = [overlay('a'), overlay('b'), overlay('c')];
  const cases = [
    ['a', 'down'], ['c', 'up'], ['c', 'top'], ['a', 'bottom'], ['b', 'sideways'],
  ];
  for (const [id, to] of cases) {
    const moved = moveOverlay(list, id, to);
    assert.deepEqual(ids(moved), ['a', 'b', 'c'], `${id} ${to}`);
    assert.notEqual(moved, list, `${id} ${to} is a new array`);
  }
});

test('moveOverlay: unknown id returns the input copy unchanged', () => {
  const list = [overlay('a'), overlay('b')];
  for (const to of ['up', 'down', 'top', 'bottom']) {
    const moved = moveOverlay(list, 'missing', to);
    assert.deepEqual(ids(moved), ['a', 'b'], to);
    assert.notEqual(moved, list);
    assert.equal(moved[0], list[0]);
  }
  assert.deepEqual(moveOverlay([], 'a', 'up'), []);
});

test('moveOverlay: never mutates the input array or its objects', () => {
  const list = [overlay('a'), overlay('b'), overlay('c')];
  const before = JSON.parse(JSON.stringify(list));
  const moved = moveOverlay(list, 'a', 'top');
  assert.deepEqual(list, before);
  assert.deepEqual(ids(moved), ['b', 'c', 'a']);
  // The moved array holds the same overlay objects, so the list can re-render without cloning them.
  assert.equal(moved[2], list[0]);
  assert.equal(moved[0], list[1]);
  assert.equal(moved[1], list[2]);
});

test('overlayLabel: text uses the first trimmed line', () => {
  assert.equal(overlayLabel(overlay('a', { text: 'Hello\nWorld' })), 'Hello');
  assert.equal(overlayLabel(overlay('a', { text: '  padded  \nsecond line' })), 'padded');
  assert.equal(overlayLabel(overlay('a', { text: 'crlf\r\nnext' })), 'crlf');
});

test('overlayLabel: long text is ellipsised to 24 characters', () => {
  const long = 'abcdefghijklmnopqrstuvwxy';       // 25 characters
  const label = overlayLabel(overlay('a', { text: long }));
  assert.equal(label, 'abcdefghijklmnopqrstuvw…');
  assert.equal(Array.from(label).length, 24);
  const exact = 'abcdefghijklmnopqrstuvwx';       // 24 characters: kept whole
  assert.equal(overlayLabel(overlay('a', { text: exact })), exact);
});

test('overlayLabel: sticker file name without .svg, dashes become spaces', () => {
  assert.equal(overlayLabel({ id: 's', type: 'sticker', sticker: 'thumbs-up.svg' }), 'thumbs up');
  assert.equal(overlayLabel({ id: 's', type: 'sticker', sticker: 'heart.svg' }), 'heart');
  assert.equal(overlayLabel({ id: 's', type: 'sticker', sticker: 'sparkling-heart.svg' }), 'sparkling heart');
  assert.equal(overlayLabel({ id: 's', type: 'sticker', sticker: 'star' }), 'star');
});

test('overlayLabel: empty text or sticker falls back to the type', () => {
  assert.equal(overlayLabel(overlay('a', { text: '' })), 'text');
  assert.equal(overlayLabel(overlay('a', { text: '   \nsecond' })), 'text');
  assert.equal(overlayLabel({ id: 's', type: 'sticker', sticker: '' }), 'sticker');
  assert.equal(overlayLabel({ id: 's', type: 'sticker' }), 'sticker');
});

test('toggleOverlayHidden: visible -> hidden copy, original untouched', () => {
  const o = overlay('a');
  const hidden = toggleOverlayHidden(o);
  assert.deepEqual(hidden, { ...o, hidden: true });
  assert.equal('hidden' in o, false);
  assert.notEqual(hidden, o);
  assert.equal(hidden.id, o.id);
});

test('toggleOverlayHidden: hidden -> property removed, original untouched', () => {
  const o = overlay('a', { hidden: true });
  const shown = toggleOverlayHidden(o);
  assert.equal('hidden' in shown, false);
  assert.equal(shown.hidden, undefined);
  assert.equal(o.hidden, true);
  assert.deepEqual(shown, overlay('a'));
});

test('toggleOverlayHidden: explicit false becomes hidden', () => {
  const o = overlay('a', { hidden: false });
  assert.equal(toggleOverlayHidden(o).hidden, true);
  assert.equal(o.hidden, false);
});
