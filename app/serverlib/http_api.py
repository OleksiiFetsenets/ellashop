"""Local HTTP API and static file handler.

Owns: the threaded request handler, request-size parsing, JSON/file responses, and all GET/POST routes.
Must not: implement storage, cleanup, settings or update rules itself; routes call those modules.
Callers: app.make_server builds Server(..., Handler); tests start the same loopback server.
"""

import http.server
import importlib.util
import io
import json
import mimetypes
import re
import shutil
import threading
import urllib.parse
import zipfile
from datetime import datetime
from pathlib import Path

import media
import server_i18n
import update
from . import cleanup, config, settings, storage, system, updates

tr = server_i18n.tr


# Content-Length as a non-negative whole number; a missing header is 0, a malformed one is refused.
def content_length(value):
    try:
        length = int(value or 0)
    except (TypeError, ValueError):
        raise ValueError(tr('server_body_too_large'))
    if length < 0:
        raise ValueError(tr('server_body_too_large'))
    return length


# Routes the local HTTP API while serving index.html and other static assets.
class Handler(http.server.SimpleHTTPRequestHandler):
    # The UI loads as ES modules, which browsers refuse unless served as JavaScript; Windows
    # registry MIME entries can say text/plain, so .js is fixed here instead of guessed.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}
    # Keep-alive: a page load is ~70 requests. With HTTP/1.0 every one closes its connection and leaves a
    # TIME_WAIT socket; after a few reloads macOS reuses a port that still matches one and the browser's
    # request hangs. Every response sends Content-Length and do_POST reads the whole body, so connections
    # can be reused; idle ones close after `timeout` seconds.
    protocol_version = "HTTP/1.1"
    timeout = 60

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(config.STATIC), **kwargs)

    def log_message(self, fmt, *args):
        pass

    # Sent with every response, including static files.
    def end_headers(self):
        # Always serve fresh files so updated scripts are never stale in the browser cache.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_body(self):
        return self.body

    def read_json(self):
        data = json.loads(self.read_body())
        if not isinstance(data, dict):
            raise ValueError(tr('server_expected_json_object'))
        return data

    # 404 for a missing file/order, 400 for any other validation error.
    def order_error(self, error):
        return self.send_json({"error": str(error)}, 404 if isinstance(error, FileNotFoundError) else 400)

    def send_file(self, file):
        data = file.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(file.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # Return saved state, source photos, settings, or static browser assets.
    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if url.path == "/api/version":
            return self.send_json({"version": update.current_version(), "update": updates.update_status()})
        if url.path == "/api/languages":
            return self.send_json({"current": server_i18n.ui_language(), "languages": server_i18n.ui_languages()})
        if url.path == "/api/storage":
            try:
                return self.send_json(cleanup.storage_data())
            except (ValueError, json.JSONDecodeError) as e:
                return self.order_error(e)
        if url.path == "/api/orders":
            config.ORDERS.mkdir(parents=True, exist_ok=True)
            orders = []
            for path in config.ORDERS.iterdir():
                if path.is_dir() and not path.is_symlink() and config.ORDER_ID.fullmatch(path.name) and (path / "order.json").is_file():
                    orders.append(storage.order_summary(storage.order_data(path.name)))
            return self.send_json(sorted(orders, key=lambda x: (x["updated"], x["id"]), reverse=True))
        match = re.fullmatch(r"/api/orders/([^/]+)", url.path)
        if match:
            try:
                data = storage.order_data(match[1])
                return self.send_json(data | {"folder": storage.order_summary(data)["folder"]})
            except (ValueError, FileNotFoundError) as e:
                return self.order_error(e)
        match = re.fullmatch(r"/orders/([^/]+)/files/(.+)", url.path)
        if match:
            try:
                return self.send_file(storage.stored_file(storage.order_path(match[1]), match[2]))
            except (ValueError, FileNotFoundError) as e:
                return self.order_error(e)
        match = re.fullmatch(r"/api/workspace/([^/]+)", url.path)
        if match:
            try:
                path = storage.workspace_path(match[1])
                return self.send_json(storage.workspace_data(match[1], path))
            except ValueError as e:
                return self.order_error(e)
        match = re.fullmatch(r"/workspace/([^/]+)/files/(.+)", url.path)
        if match:
            try:
                return self.send_file(storage.stored_file(storage.workspace_path(match[1]), match[2]))
            except (ValueError, FileNotFoundError) as e:
                return self.order_error(e)
        # Language file generated on the fly: the chosen language's strings merged over English.
        if url.path == "/lang.js":
            lang = server_i18n.ui_language()
            body = f"'use strict';\nconst LANG = {json.dumps(lang)};\nconst STRINGS = {json.dumps(server_i18n.ui_strings(lang), ensure_ascii=False)};\n".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if url.path == "/api/local-fonts":
            return self.send_json(storage.local_fonts())
        # Which optional features are installed (background removal, face detection).
        if url.path == "/api/config":
            return self.send_json({"localBg": importlib.util.find_spec("rembg") is not None,
                                   "faces": importlib.util.find_spec("cv2") is not None and config.FACE_MODEL.is_file()})
        if url.path == "/api/incoming":
            config.INCOMING.mkdir(parents=True, exist_ok=True)
            files = sorted(
                (p for p in config.INCOMING.iterdir() if p.suffix.lower() in config.IMAGE_EXT),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
            return self.send_json([p.name for p in files])
        if url.path.startswith("/incoming/"):
            path = config.INCOMING / storage.safe_name(urllib.parse.unquote(url.path[len("/incoming/"):]))
            if not path.is_file():
                return self.send_error(404)
            data = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        # Anything under these prefixes that matched no route above is a malformed path, not a static file.
        if url.path.startswith(("/api/orders/", "/orders/", "/api/workspace/", "/workspace/")):
            return self.send_json({"error": tr('server_invalid_order_path')}, 400)
        return super().do_GET()

    # Handle uploads, edits, exports, cleanup, and update requests from the UI.
    # Routes are tried in order: exact paths first, then pattern routes; unmatched requests end with 404.
    def do_POST(self):
        # Read the whole body first, so a reply sent without it never leaves bytes on a kept-alive connection.
        try:
            length = content_length(self.headers.get("Content-Length"))
        except ValueError:
            self.close_connection = True  # the unread body would poison a kept-alive connection
            return self.send_json({"error": tr('server_body_too_large')}, 413)
        if length > config.MAX_BODY:
            self.close_connection = True
            return self.send_json({"error": tr('server_body_too_large')}, 413)
        self.body = self.rfile.read(length)
        url = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(url.query)
        for route in (self._post_focus, self._post_language, self._post_update, self._post_storage,
                      self._post_workspace, self._post_orders, self._post_media, self._post_exports):
            if route(url, query):
                return
        self.send_error(404)

    # Another launch of the app asks this instance to bring its window forward (see app.connect_existing).
    def _post_focus(self, url, query):
        if url.path != "/api/focus":
            return False
        hook = getattr(self.server, "focus_hook", None)
        if hook:
            threading.Thread(target=hook, daemon=True).start()
        self.send_json({"ok": True})
        return True

    def _post_language(self, url, query):
        if url.path != "/api/language":
            return False
        try:
            code = self.read_json().get("language")
            if not isinstance(code, str) or code not in {item["code"] for item in server_i18n.ui_languages()}:
                raise ValueError(tr('server_invalid_language'))
            settings.write_settings(language=code)
            self.send_json({"language": code})
        except (ValueError, json.JSONDecodeError) as e:
            self.order_error(e)
        return True

    # After a successful update or rollback the reply goes out first, then the server restarts itself.
    def _post_update(self, url, query):
        if url.path not in ("/api/update", "/api/update/rollback"):
            return False
        try:
            if url.path.endswith("/rollback"):
                update.rollback()
            else:
                repo = updates.update_repo()
                if not repo:
                    self.send_json({"error": tr('server_updates_disabled')}, 400)
                    return True
                latest = update.check(repo)
                if not latest["available"] or not latest["asset_url"]:
                    self.send_json({"error": tr('server_no_update_available')}, 400)
                    return True
                update.apply(latest["asset_url"])
            self.send_json({"ok": True, "restart": True})
            system.schedule_restart(self.server)
        except Exception as error:
            self.send_json({"error": str(error)}, 500)
        return True

    # /api/storage/full-clean and /api/storage/{clean,settings}.
    def _post_storage(self, url, query):
        if url.path == "/api/storage/full-clean":
            try:
                if self.read_json() != {"confirm": "everything"}:
                    raise ValueError(tr('server_full_cleanup_confirmation'))
                self.send_json(cleanup.full_clean())
            except (ValueError, json.JSONDecodeError) as e:
                self.order_error(e)
            return True
        if url.path not in ("/api/storage/clean", "/api/storage/settings"):
            return False
        try:
            body = self.read_json()
            if url.path.endswith("/settings"):
                self.send_json({"auto_clean": settings.save_auto_clean_settings(body.get("auto_clean"))})
            else:
                if set(body) - {"target", "days", "keep"}:
                    raise ValueError(tr('server_invalid_cleanup_options'))
                if "days" in body:
                    settings.clean_days(body["days"], 1 if body.get("target") == "print_ready" else 0)
                self.send_json(cleanup.clean_storage(body.get("target"), body.get("days"), body.get("keep")))
        except (ValueError, json.JSONDecodeError) as e:
            self.order_error(e)
        return True

    # /api/workspace/<tab> saves state, /files uploads a photo, /clear deletes the whole workspace.
    def _post_workspace(self, url, query):
        match = re.fullmatch(r"/api/workspace/([^/]+)(?:/(files|clear))?", url.path)
        if not match:
            if url.path.startswith("/api/workspace/"):
                self.send_json({"error": tr('server_invalid_workspace_path')}, 400)
                return True
            return False
        try:
            tab, action = match.groups()
            path = storage.workspace_path(tab)
            if action == "clear":
                with config.ORDER_LOCK:
                    config.WORKSPACE.mkdir(parents=True, exist_ok=True)
                    if path.exists():
                        if (path / "files").is_symlink() or (path / "state.json").is_symlink():
                            raise ValueError(tr('server_invalid_workspace_path'))
                        shutil.rmtree(path)
                self.send_json({"ok": True})
                return True
            path.mkdir(parents=True, exist_ok=True)
            if action == "files":
                file = storage.upload_file(path, query.get("name", ["photo.jpg"])[0], self.read_body())
                self.send_json({"file": file}, 201)
                return True
            state = self.read_json()
            # Locked with the clear path above: a save racing a clear must not recreate the folder.
            with config.ORDER_LOCK:
                if (path / "state.json").is_symlink():
                    raise ValueError(tr('server_invalid_workspace_state'))
                storage.write_state(path, "state.json", storage.with_version(state))
            self.send_json(state)
        except (ValueError, json.JSONDecodeError) as e:
            self.order_error(e)
        return True

    # /api/orders creates an order; /state saves it, /files uploads into it, /delete removes it.
    def _post_orders(self, url, query):
        if url.path == "/api/orders":
            try:
                body = self.read_json()
                name = body.get("name", "")
                if not isinstance(name, str):
                    raise ValueError(tr('server_invalid_order_name'))
                with config.ORDER_LOCK:
                    config.ORDERS.mkdir(parents=True, exist_ok=True)
                    # Same-second collisions get a -2, -3... suffix (see config.ORDER_ID).
                    base = datetime.now().strftime("%Y%m%d-%H%M%S")
                    ident = base
                    n = 2
                    while (config.ORDERS / ident).exists():
                        ident = f"{base}-{n}"
                        n += 1
                    path = config.ORDERS / ident
                    (path / "files").mkdir(parents=True)
                    now = datetime.now().astimezone().isoformat()
                    data = {"id": ident, "name": name, "created": now, "updated": now, "state": {}}
                    storage.write_order(path, data)
                self.send_json(data | storage.order_summary(data), 201)
            except (ValueError, json.JSONDecodeError) as e:
                self.order_error(e)
            return True
        match = re.fullmatch(r"/api/orders/([^/]+)/(state|files|delete)", url.path)
        if not match:
            if url.path.startswith("/api/orders/"):
                self.send_json({"error": tr('server_invalid_order_path')}, 400)
                return True
            return False
        ident, action = match.groups()
        try:
            path = storage.order_path(ident)
            if action == "state":
                body = self.read_json()
                if not isinstance(body.get("name"), str) or not isinstance(body.get("state"), dict):
                    raise ValueError(tr('server_expected_name_state'))
                # Read-modify-write under the lock: a pagehide beacon can race a normal save.
                with config.ORDER_LOCK:
                    data = storage.order_data(ident)
                    data["name"] = body["name"]
                    data["state"] = storage.with_version(body["state"])
                    data["updated"] = datetime.now().astimezone().isoformat()
                    storage.write_order(path, data)
                self.send_json(data | {"folder": storage.order_summary(data)["folder"]})
                return True
            data = storage.order_data(ident)
            if action == "files":
                file = storage.upload_file(path, query.get("name", ["photo.jpg"])[0], self.read_body())
                self.send_json({"file": file}, 201)
                return True
            cleanup.delete_order(ident)
            self.send_json({"ok": True})
        except (ValueError, FileNotFoundError, json.JSONDecodeError) as e:
            self.order_error(e)
        return True

    # Face detection and image-zip extraction.
    def _post_media(self, url, query):
        if url.path == "/api/faces":
            try:
                self.send_json(media.detect_faces(self.read_body()))
            except Exception as e:
                self.send_json({"error": str(e)}, 500)
            return True
        # Extract only image files from an uploaded zip into incoming, skipping folders, hidden files and
        # macOS metadata; refuses archives over 2 GB unpacked or 2000 images (zip bomb guard).
        if url.path == "/api/unzip":
            try:
                with zipfile.ZipFile(io.BytesIO(self.read_body())) as archive:
                    images = []
                    total = 0
                    for info in archive.infolist():
                        parts = info.filename.replace("\\", "/").split("/")
                        name = parts[-1]
                        if (info.is_dir() or "__MACOSX" in parts or not name or
                                name.startswith(".") or Path(name).suffix.lower() not in config.IMAGE_EXT):
                            continue
                        total += info.file_size
                        images.append(info)
                        if total > 2 * 1024 ** 3 or len(images) > 2000:
                            self.send_json({"error": tr('server_zip_too_large')}, 400)
                            return True
                    config.INCOMING.mkdir(parents=True, exist_ok=True)
                    names = []
                    for info in images:
                        name = storage.safe_name(info.filename.replace("\\", "/").split("/")[-1])
                        path = storage.unique_path(config.INCOMING, name)
                        with archive.open(info) as source, path.open("wb") as target:
                            while chunk := source.read(1024 * 1024):
                                target.write(chunk)
                        names.append(path.name)
                self.send_json({"files": names})
            except (zipfile.BadZipFile, EOFError, ValueError):
                self.send_json({"error": tr('server_invalid_zip')}, 400)
            return True
        return False

    # Export JPEGs and open the exports folder.
    def _post_exports(self, url, query):
        if url.path == "/api/save":
            folder = query.get("folder", [""])[0]
            target = config.PRINT_READY / storage.order_folder(folder) if folder else config.PRINT_READY
            target.mkdir(parents=True, exist_ok=True)
            path = storage.unique_path(target, storage.safe_name(query.get("name", ["photo.jpg"])[0]))
            path.write_bytes(self.read_body())
            self.send_json({"saved": f"{target.name}/{path.name}" if folder else path.name})
            return True
        # Opens the order's export folder in the file manager, or print_ready itself if it does not exist yet.
        if url.path == "/api/open-folder":
            config.PRINT_READY.mkdir(parents=True, exist_ok=True)
            folder = query.get("folder", [""])[0]
            target = config.PRINT_READY / storage.order_folder(folder) if folder else config.PRINT_READY
            system.open_folder(target if target.is_dir() else config.PRINT_READY)
            self.send_json({"ok": True})
            return True
        if url.path == "/api/remove-bg-local":
            try:
                png = media.BACKGROUND_REMOVER.remove(self.read_body())
            except Exception as e:
                self.send_json({"error": str(e)}, 500)
                return True
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(png)))
            self.end_headers()
            self.wfile.write(png)
            return True
        return False
