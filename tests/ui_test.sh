#!/bin/bash
# Browser tests (needs Node 22+ and Google Chrome): starts Ellashop on port 8799 with throw-away data (never touches photos/),
# runs every journey in tests/ui/ in order and prints ✓/✗ per step. Screenshots go to the temp folder.
set -u
cd "$(dirname "$0")/.."
# UI_TEST_PORT picks another port (journeys are rewritten from localhost:8799 on the fly).
PORT=${UI_TEST_PORT:-8799}
# Refuse to run when something already listens on the port (e.g. a manual test build on real photos):
# the journeys would drive that server instead, and 5_full_cleanup deletes everything it holds.
if curl -s -m1 http://localhost:$PORT/api/version >/dev/null; then
  echo "Port $PORT is already in use — stop that Ellashop first."; exit 2
fi
PY=${PYTHON:-app/.venv/bin/python3}   # PYTHON=… points at another Python with Pillow
DATA=$(mktemp -d)
# Test photos go into incoming; recreated before each journey because 5_full_cleanup empties incoming.
make_photos() {
mkdir -p "$DATA/incoming"
"$PY" - "$DATA/incoming" <<'PYEOF'
import sys
from PIL import Image, ImageDraw
for i, (w, h) in enumerate([(3000, 2000), (2000, 3000)] * 3):  # test0–test5 (Collage uses all six)
    im = Image.new('RGB', (w, h)); d = ImageDraw.Draw(im)
    for y in range(0, h, 10): d.rectangle((0, y, w, y + 10), fill=(40 + y * 150 // h, 90, 200 - y * 120 // h))
    d.ellipse((w//2 - 300, h//3 - 380, w//2 + 300, h//3 + 380), fill=(225, 185, 150))
    d.rectangle((w//2 - 600, h//3 + 380, w//2 + 600, h), fill=(30, 30, 40))
    im.save(f'{sys.argv[1]}/test{i}.jpg', quality=92)
PYEOF
}
make_photos
ELLASHOP_DATA="$DATA" "$PY" -c "
import sys, pathlib; sys.path.insert(0, 'app'); import server, serverlib.config
serverlib.config.SETTINGS = pathlib.Path('$DATA') / 'settings.json'  # never the developer's own app/settings.json
server.prepare(); server.make_server($PORT).serve_forever()" > "$DATA/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; wait $SERVER 2>/dev/null' EXIT
for _ in $(seq 1 40); do curl -s -m1 http://localhost:$PORT/api/version >/dev/null && break; sleep 0.25; done
status=0
# Unit tests for the pure maths (fast, no browser). A directory argument breaks on Node 24, hence the glob.
echo "== unit tests ($(ls tests/unit/*.test.mjs | xargs -n1 basename | tr '\n' ' '))"
if node --test "tests/unit/*.test.mjs" > "$DATA/unit.log" 2>&1; then
  echo "   passed ($(grep -E '^ℹ (tests|pass|fail) ' "$DATA/unit.log" | tr '\n' ' '))"
else
  status=1; grep -E '^ℹ (tests|pass|fail) |^✖' "$DATA/unit.log" | sed 's/^/   /'; echo "   log: $DATA/unit.log"
fi
# Server helpers (path safety, ids, state writes, translations, media config) run the same way, without a browser.
echo "== server unit tests"
if "$PY" tests/unit/test_server.py > "$DATA/server_unit.log" 2>&1 &&
   "$PY" tests/unit/test_http.py >> "$DATA/server_unit.log" 2>&1 &&
   "$PY" tests/unit/test_media_i18n.py >> "$DATA/server_unit.log" 2>&1; then
  echo "   passed ($(grep -E '^Ran [0-9]+ tests' "$DATA/server_unit.log" | tr '\n' ' '))"
else
  status=1; tail -20 "$DATA/server_unit.log" | sed 's/^/   /'; echo "   log: $DATA/server_unit.log"
fi
# Journeys share one data dir, so the order is part of the contract: 1_load_tabs seeds the photos that
# 10-13 read, and 5_full_cleanup empties the app for the Collage journeys.
FLOWS=(1_load_tabs 10_language_picker 11_grid_keys 12_composition_keys 13_white_sheet 14_hotkeys
  15_layers 2_shortcuts_editor 3_resume_fresh 4_custom_size 4b_local_fonts 5_full_cleanup
  6_collage 7_collage_magnet 8_collage_to_canvas 9_passport_margin)
for name in "${FLOWS[@]}"; do
  flow="tests/ui/$name.json"
  [ -f "$flow" ] || { echo "missing journey $flow"; status=1; continue; }
  make_photos
  echo "== $name.json"
  sed "s#localhost:8799#localhost:$PORT#g" "$flow" > "$DATA/steps.json"
  if node tests/run_flow.mjs "$DATA/steps.json" "$DATA/shots/$(basename "$flow" .json)" > "$DATA/flow.log" 2>&1; then
    echo "   passed ($(grep -c '✓ step' "$DATA/flow.log") steps)"
  else
    status=1; grep -E '✗ step' "$DATA/flow.log" | sed 's/^/   /'
  fi
done
# 6_collage saves one sheet: it must be a real 10×15 cm print, 1181×1772 px at 300 DPI.
if ! "$PY" - "$DATA/print_ready/Collage" <<'PYEOF'
import sys
from pathlib import Path
from PIL import Image
files = sorted(Path(sys.argv[1]).glob('collage_1_*.jpg'))
im = Image.open(files[0]) if files else None
ok = bool(im) and im.size == (1181, 1772) and tuple(round(v) for v in im.info.get('dpi', (0, 0))) == (300, 300)
print('== collage export', 'passed' if ok else f'FAILED: {files[0].name if files else "no file"} {im.size if im else ""}')
sys.exit(0 if ok else 1)
PYEOF
then status=1; fi
# 9_passport_margin saves one single passport photo: exact 35×45 mm at 300 DPI = 413×531 px.
if ! "$PY" - "$DATA/print_ready/Passport 3.5x4.5" <<'PYEOF'
import sys
from pathlib import Path
from PIL import Image
files = sorted(Path(sys.argv[1]).glob('test1_passport_35x45*.jpg'))
single = [f for f in files if '_x' not in f.name]
im = Image.open(single[0]) if single else None
ok = bool(im) and im.size == (413, 531) and tuple(round(v) for v in im.info.get('dpi', (0, 0))) == (300, 300)
print('== passport single export', 'passed' if ok else f'FAILED: {[f.name for f in files]} {im.size if im else ""}')
sys.exit(0 if ok else 1)
PYEOF
then status=1; fi
echo "screenshots: $DATA/shots"
exit $status
