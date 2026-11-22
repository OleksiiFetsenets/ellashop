// Visual row navigation for the photo grid (app/static/js/grid-nav.js). Rects are laid out as CSS
// auto-fill would place them: three 200px cards per row, 210px pitch.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { gridTarget } = await import('../../app/static/js/grid-nav.js');

// 5 cards, 3 columns: rows [0 1 2] and [3 4].
const rects = [0, 1, 2, 3, 4].map(i => ({
  top: Math.floor(i / 3) * 220, left: (i % 3) * 210, width: 200, height: 200,
}));

test('ArrowRight walks the visual order and wraps from the last card to the first', () => {
  assert.equal(gridTarget(rects, 0, 'ArrowRight'), 1);
  assert.equal(gridTarget(rects, 2, 'ArrowRight'), 3);   // last card of row 0 -> first of row 1
  assert.equal(gridTarget(rects, 4, 'ArrowRight'), 0);   // last card wraps
});

test('ArrowLeft walks back and wraps from the first card to the last', () => {
  assert.equal(gridTarget(rects, 3, 'ArrowLeft'), 2);    // first card of row 1 -> last of row 0
  assert.equal(gridTarget(rects, 0, 'ArrowLeft'), 4);
});

test('ArrowDown keeps the column; ArrowUp clamps to the row’s last card', () => {
  assert.equal(gridTarget(rects, 1, 'ArrowDown'), 4);
  assert.equal(gridTarget(rects, 0, 'ArrowDown'), 3);
  assert.equal(gridTarget(rects, 2, 'ArrowDown'), 4);    // no third card in row 1 -> nearest
  assert.equal(gridTarget(rects, 4, 'ArrowUp'), 1);
  assert.equal(gridTarget(rects, 4, 'ArrowDown'), null); // no row below
});

test('RTL mirrors the horizontal direction', () => {
  // Same grid mirrored: card 0 sits at the right edge.
  const rtl = [0, 1, 2, 3, 4].map(i => ({
    top: Math.floor(i / 3) * 220, left: 420 - (i % 3) * 210, width: 200, height: 200,
  }));
  assert.equal(gridTarget(rtl, 0, 'ArrowLeft', true), 1);
  assert.equal(gridTarget(rtl, 1, 'ArrowRight', true), 0);
});
