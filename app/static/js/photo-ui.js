// Shared page UI, assembled from four modules: markup (photo-controls), wiring (photo-control-wiring),
// the photo list/grid (photo-grid) and the keyboard handler (photo-keys). PhotoUI keeps the same
// public shape the pages and tests use, so the pages import nothing new.

import { adjustRow, blurControls, dropZone, fillModeSeg, guideChecks, mount, orientSeg, saveActions, stage } from './photo-controls.js';
import { formatBar, syncAdjust, wireAdjust, wireGuides, wireSave } from './photo-control-wiring.js';
import { neighbour, paintCached, photoCanvas, photoGrid, queueRow, renderQueue, stepBar, tabs } from './photo-grid.js';
import { keys } from './photo-keys.js';

export const PhotoUI = {
  mount, dropZone, stage, orientSeg, fillModeSeg, blurControls, adjustRow, guideChecks, saveActions,
  wireAdjust, syncAdjust, wireGuides, wireSave, formatBar, renderQueue, photoGrid, photoCanvas, paintCached, stepBar,
  neighbour, tabs, keys, queueRow,
};
