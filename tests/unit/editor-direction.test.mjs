// Text box direction (app/static/js/editor.js): the textarea follows the first strong character, so
// Hebrew and Arabic are typed and pasted in the same direction the canvas prints them.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { textDirection } = await import('../../app/static/js/editor.js');
const { RTL_TEXT } = await import('../../app/static/js/photo-render.js');

test('Hebrew and Arabic are right-to-left', () => {
  for (const text of ['שלום', 'מזל טוב!', 'ا', 'مرحبا بالعالم', 'עוגה 12']) {
    assert.equal(textDirection(text), 'rtl', text);
  }
});

test('Latin, digits-only and empty text stay left-to-right', () => {
  for (const text of ['Hello', 'A', '123', '', '   ', '12:30']) {
    assert.equal(textDirection(text), 'ltr', text);
  }
});

test('the first strong character wins over later ones', () => {
  assert.equal(textDirection('123 שלום'), 'rtl');
  assert.equal(textDirection('  A שלום'), 'ltr');
  assert.equal(textDirection('\nשלום Hello'), 'rtl');
});

test('digits and emoji do not decide the direction', () => {
  assert.equal(textDirection('😀 שלום'), 'rtl');
  assert.equal(textDirection('😀 Hello'), 'ltr');
});

test('one RTL test is shared with the renderer', () => {
  // The same ranges decide canvas drawing and the text box; a new script added to one must be in both.
  for (const text of ['שלום', 'مرحبا', 'Hello']) assert.equal(textDirection(text) === 'rtl', RTL_TEXT.test(text), text);
});
