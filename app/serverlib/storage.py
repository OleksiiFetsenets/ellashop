"""Storage paths, validation and atomic JSON/file writes.

Owns: safe names, unique paths, order/workspace resolution, order metadata, state writes, uploads,
stored-file download resolution and local font discovery.
Must not: clean or delete storage, serve HTTP, or know page/UI state. All mutable roots are read through
config (config.ORDERS, config.WORKSPACE, config.STATIC) so tests can point them at a temp folder.
Callers: cleanup, settings, http_api, app, and tests.
"""

import json
import os
import re
import tempfile
import urllib.parse
from pathlib import Path

import server_i18n
from . import config


# Strip any directory part and replace unusual characters, so a client-supplied name stays inside its folder.
def safe_name(name):
    name = Path(name).name
    name = re.sub(r"[^\w.\- ]+", "_", name, flags=re.UNICODE).strip() or "photo.jpg"
    return name


# folder/name, or name_2, name_3... if it already exists, so nothing is overwritten.
def unique_path(folder, name):
    path = folder / name
    stem, ext = path.stem, path.suffix
    n = 2
    while path.exists():
        path = folder / f"{stem}_{n}{ext}"
        n += 1
    return path


# Safe folder name for an export (also used for names typed by the user).
def order_folder(name):
    return safe_name(name).strip(". ") or "order"


# Resolve only validated order identifiers inside the working-order directory.
def order_path(ident):
    if not config.ORDER_ID.fullmatch(ident):
        raise ValueError(server_i18n.tr('server_invalid_order_id'))
    path = config.ORDERS / ident
    if path.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_order_path'))
    return path


# Read an order and validate its persisted state before returning it.
def order_data(ident):
    path = order_path(ident) / "order.json"
    if path.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_order_path'))
    if not path.is_file():
        raise FileNotFoundError(ident)
    return json.loads(path.read_text(encoding="utf-8"))


# List/response view of an order. `folder` is the name, or the date-time taken from the id when unnamed.
def order_summary(data):
    state = data.get("state") or {}
    counts = {}
    for key, field in (("prints", "items"),):
        section = state.get(key)
        items = section.get(field) if isinstance(section, dict) else None
        counts[key] = len(items) if isinstance(items, list) else 0
    ident = data["id"]
    return {key: data[key] for key in ("id", "name", "created", "updated")} | {
        "folder": data["name"] or f"{ident[:4]}-{ident[4:6]}-{ident[6:8]}_{ident[9:11]}-{ident[11:13]}",
        "counts": counts,
    }


# Stamp the layout version on a state object before it is saved (the browser ignores it on restore).
def with_version(state):
    return {**state, "version": config.STATE_VERSION}


# Persist JSON state alongside its stored source photos.
# Written to a temp file and renamed over the target, so a crash never leaves half a JSON file.
def write_state(path, filename, data):
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path, prefix=".state-", delete=False) as tmp:
        json.dump(data, tmp, ensure_ascii=False)
        name = tmp.name
    try:
        os.replace(name, path / filename)
    finally:
        if os.path.exists(name):
            os.unlink(name)


# Persist order metadata under the order lock.
def write_order(path, data):
    write_state(path, "order.json", data)


# Keep Canvas, Passport, and Collage work outside the selected Prints order.
def workspace_path(tab):
    if tab not in ("canvas", "passport", "collage"):
        raise ValueError(server_i18n.tr('server_invalid_workspace_tab'))
    if config.WORKSPACE.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_workspace_path'))
    path = config.WORKSPACE / tab
    if path.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_workspace_path'))
    return path


# Resolve a stored photo for download; the name must already be in its safe form.
def stored_file(path, name):
    name = urllib.parse.unquote(name)
    if name != safe_name(name) or name in (".", ".."):
        raise ValueError(server_i18n.tr('server_invalid_file_name'))
    folder = path / "files"
    file = folder / name
    if folder.is_symlink() or file.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_file_path'))
    if not file.is_file():
        raise FileNotFoundError(name)
    return file


# Store an uploaded source image under a safe, unique filename.
def upload_file(path, raw, body):
    if raw != Path(raw).name or raw in (".", "..") or "/" in raw or "\\" in raw:
        raise ValueError(server_i18n.tr('server_invalid_file_name'))
    folder = path / "files"
    if folder.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_file_path'))
    folder.mkdir(exist_ok=True)
    with config.ORDER_LOCK:
        file = unique_path(folder, safe_name(raw))
        file.write_bytes(body)
    return file.name


def local_fonts():
    """Optional fonts installed on this computer only: app/static/fonts/local/fonts.json, a list of
    {"name", "regular", "bold"?} with the font files in the same folder (the folder is never shipped)."""
    folder = config.STATIC / "fonts" / "local"
    try:
        entries = json.loads((folder / "fonts.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    fonts = []
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict) or not re.fullmatch(r"[\w .-]{1,40}", str(entry.get("name", ""))):
            continue
        files = {key: entry.get(key) for key in ("regular", "bold") if entry.get(key)}
        if "regular" in files and all(isinstance(f, str) and "/" not in f and "\\" not in f
                                      and (folder / f).is_file() for f in files.values()):
            fonts.append({"name": entry["name"], **files})
    return fonts


# Saved state of a workspace tab, or the empty state of that tab when nothing was saved yet.
def workspace_data(tab, path):
    state_file = path / "state.json"
    if state_file.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_workspace_state'))
    if state_file.is_file():
        return json.loads(state_file.read_text(encoding="utf-8"))
    if tab == "canvas":
        return {"items": [], "sel": 0}
    if tab == "collage":
        return {"photos": [], "sheets": [], "active": 0}
    return {"jobs": [], "active": 0}
