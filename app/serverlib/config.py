"""Runtime constants for the local Ellashop server.

Owns: paths, data roots, locks, request limits, format versions and face-model paths.
Must not: contain functions, read request data, or create folders — importers only read values.
Callers: every serverlib module; tests override paths here (config.ORDERS, config.WORKSPACE,
config.SETTINGS) so helpers can run against a throw-away folder.
"""

import os
import re
import threading
from pathlib import Path

# app/serverlib/config.py -> app/
APP = Path(__file__).resolve().parent.parent
STATIC = APP / "static"
# Machine settings (language, auto-clean, background model); the browser tests point this at their own data folder.
SETTINGS = APP / "settings.json"
ROOT = APP.parent
DATA = Path(os.environ.get("ELLASHOP_DATA") or ROOT / "photos")
INCOMING = DATA / "incoming"
PRINT_READY = DATA / "print_ready"
ORDERS = DATA / "orders"
WORKSPACE = DATA / "workspace"
CLEAN_LOG = DATA / "cleanup.log"
PORT = int(os.environ.get("ELLASHOP_PORT", "8765"))

if os.environ.get("ELLASHOP_MODELS"):
    os.environ["U2NET_HOME"] = os.environ["ELLASHOP_MODELS"]

# Order ids look like 20260131-142530 (date-time), with -2, -3... added when two are created in one second.
ORDER_ID = re.compile(r"\d{8}-\d{6}(?:-\d+)?\Z")
# Held while creating orders/files and clearing workspaces so concurrent requests cannot interleave.
ORDER_LOCK = threading.Lock()
# Serialised so two quick clicks cannot both open a window before the first one exists.
OPEN_FOLDER_LOCK = threading.Lock()
# Largest request body accepted: a photo upload or a state save, never more. Refuses a stray huge POST.
MAX_BODY = 200 * 1024 * 1024
# Saved layouts carry a version so a future format change can migrate instead of guessing.
STATE_VERSION = 1
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".bmp", ".gif"}
BG_IDLE_SECONDS = 120  # helper process exits after this long without work, freeing ~2–5 GB
FACE_MODEL = APP / "models" / "face_detection_yunet_2023mar.onnx"
# One shared detector, created on first use; FACE_LOCK because OpenCV's detector is not thread-safe.
FACE_LOCK = threading.Lock()
FACE_DETECTOR = None
