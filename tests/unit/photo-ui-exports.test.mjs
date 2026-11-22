// PhotoUI is assembled from four modules; pages and journeys use this exact public shape.
import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { PhotoUI } = await import('../../app/static/js/photo-ui.js');

test('PhotoUI keeps every export the pages use', () => {
  const fns = ['mount', 'dropZone', 'stage', 'orientSeg', 'fillModeSeg', 'blurControls', 'adjustRow',
    'guideChecks', 'saveActions', 'wireAdjust', 'syncAdjust', 'wireGuides', 'wireSave', 'renderQueue',
    'photoGrid', 'photoCanvas', 'paintCached', 'stepBar', 'neighbour', 'tabs'];
  for (const name of fns) assert.equal(typeof PhotoUI[name], 'function', name);
  assert.equal(typeof PhotoUI.keys?.register, 'function');
});
