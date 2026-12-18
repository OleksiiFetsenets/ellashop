# Ellashop — the intended design

This is the authority for the app's structure: the objects, which module owns what, what is saved,
and which key does what. When code and this document disagree, the code is wrong. Section numbers are
stable because code comments cite them.

## 1. What Ellashop is

A local photo-printing tool: crop photos to print formats, lay out passport sheets and collages, and
export print-ready files. It runs on one machine, one operator, no account, no network beyond localhost;
photos never leave the computer. Everything below serves that: offline, inspectable, no build step.

## 2. The object model

- **Order** — a Prints job: a folder under `photos/orders/<id>/` with `order.json` (metadata and the
  saved Prints state, `version: 1`) and `files/` (the source photos). Orders are created, renamed,
  switched and deleted from the header.
- **Item** — one photo being placed on one print: the loaded `Image`, the format, the crop
  (`zoom`, `cx`, `cy`, `rot`, `tilt`), the fill `mode` (`fill` / `fit` / `blur`), `orient`, `bg`,
  `density`, and `overlays` (text and stickers). `auto` records smart placement's reason;
  `smartPending` means "place once faces are known". Items are plain objects, mutated in place.
- **Overlay** — text or a sticker on an item: `type`, position as fractions of the frame (`x`, `y`),
  `size` in mm, `rot`, plus text fields (font, bold, colour, outline, spacing). Ids are `o<time>-<n>`.
  The array **order is the z-order** (later entries draw on top), and `hidden: true` keeps an overlay
  listed and saved while neither drawing nor hit-testing it. The Layers list (editor.js) is that order
  reversed, so its top row is the last drawn.
- **Workspace** — a tab that is not an order: **Canvas** (one large print plus wrap; the photo area is exported with 3 mm total bleed so the printer's trim does not cut the composition), **Passport**
  (jobs cut out on white, laid out on a sheet), **Collage** (sheets of cells, a photo pool). Each keeps
  `photos/workspace/<tab>/state.json` (`version: 1`) and `files/`.
- **Sheet / leaf (Collage)** — a sheet is a binary tree of splits; leaves are cells that hold one item
  or nothing. `photo-sheet.js` is the pure maths over that tree.
- **History step** — a JSON snapshot of a workspace's `state()`; undo/redo re-applies snapshots.

Saved vs runtime: `itemState()` writes items without `img`, `wrapCache`, `backdropCache` or
`faceError`; restore keeps only the fields in `ITEM_FIELDS` (`savedItem()`), so a hand-edited or
corrupt file cannot inject properties. Non-item preferences (composition guide, measurements, magnet,
order id) live in `localStorage` through one `store()`.

**Density** (`item.density`, −5…+5) is a gamma curve baked into the exported JPEG, not a printer
instruction: `gamma = 1 + 0.07 × d`, so mid-grey moves about 5% per step (−2 ≈ 10% lighter, −5 ≈ 27%).
Black and white never move, and the preview uses the same curve as the export. A printer's own density
setting applies on top, so choose one owner — app density or the printer's, not both.

## 3. Owners (one module, one job)

| Module | Owns | Must not |
|---|---|---|
| `config.js` | print/canvas/passport sizes, format ids, labels | touch the DOM |
| `photo-editor.js` | item edit operations, `Stage` (interactive preview), smart placement, face request | know a page |
| `placement.js` | source size, output mm (including Canvas bleed/front geometry), crop scale and centre (pure) | import the editor or the DOM |
| `photo-render.js` | drawing an item, export, the render cache key, blurred backdrops | own page state |
| `photo-sheet.js` | collage tree maths, passport sheet layout (pure) | touch the DOM |
| `editor.js` | text/sticker editor, its controls, and the Layers list (order, visibility, selection) | own a page |
| `photo-controls.js` | page markup builders | wiring or state |
| `photo-control-wiring.js` | adjusting sliders, guides, save buttons, format bars | build markup |
| `photo-grid.js` | photo list rows, grid/single views, cached painting, tab strips | handle keys |
| `photo-keys.js` | the one document key handler | hold page state |
| `photo-ui.js` | barrel: the public `PhotoUI` shape pages and tests use | contain logic |
| `restore.js` | saved state → items, for every workspace | know pages |
| `app-state.js` | open order/workspace, stored-file URLs, serialisation, `store()` | draw |
| `orders.js` | autosave scheduling, order lifecycle, pagehide beacon | know pages |
| `history.js` | undo/redo snapshots; asks orders to save through `historyAutosaves` | import orders |
| `workspaces.js` | registry pages register in | know a page |
| `ui.js` | drawing helpers over a canvas: composition guides, measurements, segments, drop zones | own page state |
| `tabs.js` | the tab strip that swaps the visible page | know a page |
| `shortcuts.js` | undo/redo keys and their buttons (⌘Z, ⇧⌘Z, Ctrl+Y) | handle photo keys |
| `app-config.js` | server capability flags (faces available) and settings load | own UI |
| `assets.js` | image/font/sticker loading, density filter, blank white photo | know a page |
| `i18n.js`, `dom.js`, `icons.js`, `grid-nav.js` | translations, DOM helpers, Material Symbols, grid geometry | grow into pages |
| `app/server.py` | thin entry: forwards `serverlib` and calls `main()` | hold logic |
| `app/serverlib/config.py` | paths, data roots, locks, limits, format version, face model | contain functions or create folders |
| `app/serverlib/storage.py` | safe names, order/workspace paths, atomic state writes, uploads, stored files, local fonts | clean storage or serve HTTP |
| `app/serverlib/settings.py` | `settings.json` read/write, auto-clean defaults and validation | scan or delete storage |
| `app/serverlib/cleanup.py` | file scans, storage totals, deletion log, age clean, full clean, auto-clean job | read requests or write settings |
| `app/serverlib/updates.py` | update cache, refresh policy | install updates or serve HTTP |
| `app/serverlib/system.py` | Finder/Explorer focus, open folder, deferred restart | know routes or storage |
| `app/serverlib/http_api.py` | HTTP handler, request-size parsing, all GET/POST routes | implement storage/cleanup/settings rules |
| `app/serverlib/app.py` | data-folder prep, auto-clean thread, server, port acquire, main loop | contain routes or storage rules |
| `app/serverlib/__init__.py` | configures `server_i18n`/`media`, re-exports the public server surface | contain logic |
| `app/server_i18n.py` | catalogue merge and `tr()` | read paths on its own |
| `app/media.py` | YuNet faces, rembg helper process | read paths on its own |

Pages (`prints.js`, `canvas.js`, `passport.js`, `collage*.js`, `settings.js`) wire DOM at import and
hold page state only. `main.js` is the single entry and the `window.ellashop` test handle.

## 4. Hotkeys

Photo keys are implemented only in `photo-keys.js`; pages contribute behaviour through the
`keys.register` contract (`item`, `stage`, `grid`, `changed`, `escape?`, `guides?`, `sheet?`,
`panTarget?`). Undo/redo keys and their buttons are the one other handler, in `shortcuts.js`.

**Modifier rule.** Alt is the only precision key: fine pan, fine zoom, slow wheel, and magnet off while
dragging. Shift never changes a step size — it only selects a second verb on the same key (Shift+←/→
tilt, Shift+↑/↓ font). So `+` and Shift+`=` (the same physical key) both zoom 10%. Alt+arrows and
Alt+`+`/`-` still act on the photo while a number field is focused (Passport Right/Down, tilt, custom size).
Mouse-clicked buttons drop focus, so Enter after clicking a view button reaches the photo; a control
reached by Tab keeps Enter for itself.

| Keys | Where | Action |
|---|---|---|
| ⌘Z / Ctrl+Z, ⇧⌘Z / Ctrl+Shift+Z, Ctrl+Y | app | Undo / redo (not inside fields) |
| Tab | Prints, Canvas | Grid ↔ single view (only when no control has focus) |
| Enter | a photo selected | Toggle edit lock (grid: edit this card) |
| Escape | editing / single / collage single | Leave editing; back to grid / sheet |
| ↑ ↓ ← → | browsing grid | Move selection by visual row/column |
| ↑ ↓ ← → | browsing single | Previous / next photo |
| `[` / PageUp, `]` / PageDown | single view | Previous / next photo |
| ↑ ↓ ← → | editing | Pan crop 0.5 mm (Alt 0.1 mm) |
| Shift+← / Shift+→ | editing | Tilt 0.5° (Alt 0.1°) |
| `+` `=` / `-` `_` | editing | Zoom ±10% (Alt 2%) |
| wheel (Alt = 5× slower) | editing | Zoom |
| `O` | single view | Turn / flip the composition guide |
| `1`…`9` | single view | Composition guide by picker order; same key clears |
| `1` | grid, editing a card | Rule of thirds on that card |
| `T` | single view | Add text; caret in its box with the placeholder selected |
| Shift+↑ / Shift+↓ | text selected, also while typing | Step the font through the picker, wrapping at both ends; digits always type |
| Escape | overlay text box | Leave the box |
| ↑ ↓ ← → / `+` `-` | text selected | Move 1 mm (Alt 0.2 mm) / resize 10% (Alt 2%) |
| Delete / Backspace | text selected | Delete the overlay |
| `N` | Prints | Add a blank white 20×30 sheet |

## 5. Persistence and safety

- Every JSON write goes through `write_state`: temp file plus `os.replace`, so a crash never leaves
  half a file.
- The order state read-modify-write and workspace saves take `ORDER_LOCK`, so a `pagehide` beacon
  cannot race a normal autosave. Request bodies are capped (`MAX_BODY`).
- Every order id, workspace tab and file name is validated; symlinked paths are refused.
- Saved state carries `version: 1`; a file from a newer version is not read (`savedState` returns null),
  and restore keeps only known fields with their expected types (`savedItem`), instead of spreading the file.

## 6. Tests are the contract

- `tests/unit/*.test.mjs` — pure maths (placement, sheet, grid, render key, restore, saved state).
- `tests/unit/test_server.py`, `tests/unit/test_media_i18n.py` — path safety, ids, writes, translations.
- `tests/ui/*.json` — browser journeys driven by `tests/run_flow.mjs`; the order is listed in
  `tests/ui_test.sh` because `1_load_tabs` seeds the photos that `10`–`13` read.
- A new user-visible behaviour ships with a journey or unit test that would fail without it.
