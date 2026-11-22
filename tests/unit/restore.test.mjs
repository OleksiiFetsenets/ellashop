// The shared restore helper: skips entries without a stored file, validates fields, resolves formats
// and reports a broken photo only when opening saved work ('disk').
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { restoreItem, restoreItems } = await import('../../app/static/js/restore.js');

const formats = [{ id: '10x15', w: 100, h: 150 }, { id: '20x30', w: 200, h: 300 }];
const imageFor = async file => ({ file, naturalWidth: 100, naturalHeight: 150 });

test('restoreItem builds an item from saved fields and looks the format up', async () => {
  const item = await restoreItem({ file: 'a.jpg', name: 'A', zoom: 2, fmt: '20x30', evil: 1 },
    { imageFor, formats, source: 'undo' });
  assert.equal(item.name, 'A');
  assert.equal(item.zoom, 2);
  assert.deepEqual(item.fmt, formats[1]);
  assert.equal(item.evil, undefined);
});

test('restoreItem skips an entry with no stored file', async () => {
  assert.equal(await restoreItem({ name: 'x' }, { imageFor, formats, source: 'undo' }), null);
  assert.equal(await restoreItem(null, { imageFor, formats, source: 'undo' }), null);
});

test('a broken photo is reported on disk and thrown on undo', async () => {
  const broken = async () => { throw new Error('gone'); };
  const reported = [];
  assert.equal(await restoreItem({ file: 'x.jpg' }, { imageFor: broken, formats, source: 'disk',
    onError: (saved, e) => reported.push(`${saved.name || saved.file}: ${e.message}`) }), null);
  assert.deepEqual(reported, ['x.jpg: gone']);
  await assert.rejects(restoreItem({ file: 'x.jpg' }, { imageFor: broken, formats, source: 'undo' }));
});

test('a disk load without a status line still throws, so the caller cannot store a null item', async () => {
  const broken = async () => { throw new Error('gone'); };
  await assert.rejects(restoreItem({ file: 'x.jpg' }, { imageFor: broken, formats, source: 'disk' }));
});

test('restoreItems keeps order and drops only failed entries', async () => {
  const items = await restoreItems({ items: [{ file: 'a.jpg' }, { name: 'no file' }, { file: 'b.jpg' }] },
    { imageFor, formats, source: 'disk', onError: () => {} });
  assert.deepEqual(items.map(i => i.name), ['a.jpg', 'b.jpg']);
});
