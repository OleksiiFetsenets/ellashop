// Rebuild saved photos for a workspace: resolve the stored image, validate the saved fields, look the
// format up and make an item. One owner for the restore rules, so Prints, Canvas, Passport and Collage
// cannot drift apart on what a saved item may carry.

import { PhotoEditor } from './photo-editor.js';
import { formatById } from './config.js';
import { savedItem } from './app-state.js';

// One saved item -> item, or null when it has no stored file. `formats` is the workspace's format list;
// `source` is 'disk' (opening saved work: report a broken photo and keep going) or 'undo' (throw).
// onError(saved, error) is the page's status line for the disk case.
export async function restoreItem(saved, { imageFor, formats, source, onError }) {
  if (!saved?.file) return null;
  try {
    return PhotoEditor.newItem(await imageFor(saved.file), saved.name || saved.file,
      { ...savedItem(saved), fmt: formatById(formats, saved.fmt) });
  } catch (e) {
    // A disk load reports a broken photo and keeps going only when the caller gave it a status line;
    // without one the error must reach the caller's own catch (Passport wraps each job in one).
    if (source !== 'disk' || !onError) throw e;
    onError(saved, e);
    return null;
  }
}

// A saved state's items array -> items (skipping entries that failed to load).
export async function restoreItems(state, options) {
  const items = [];
  for (const saved of state?.items || []) {
    const item = await restoreItem(saved, options);
    if (item) items.push(item);
  }
  return items;
}
