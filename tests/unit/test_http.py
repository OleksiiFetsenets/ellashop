# Contract tests for the local HTTP API (app/serverlib/http_api.py).
# A real loopback server on a free port, throw-away data folder, no model and no Finder/Explorer:
# every route is asked for a good request (expected status + body) and a bad one (expected refusal).

import io
import json
import os
import socket
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
DATA = tempfile.TemporaryDirectory()
os.environ["ELLASHOP_DATA"] = DATA.name
sys.path.insert(0, str(ROOT / "app"))

import media  # noqa: E402
import serverlib.system as system  # noqa: E402
from serverlib import config, http_api, settings, storage  # noqa: E402


class ApiBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        base = Path(cls.tmp.name)
        cls.data = base
        cls.folder = base
        # Every mutable root is overridden through config, never through the environment.
        cls.saved = {name: getattr(config, name) for name in
                     ("DATA", "INCOMING", "PRINT_READY", "ORDERS", "WORKSPACE", "SETTINGS", "CLEAN_LOG")}
        config.DATA = base
        config.INCOMING = base / "incoming"
        config.PRINT_READY = base / "print_ready"
        config.ORDERS = base / "orders"
        config.WORKSPACE = base / "workspace"
        config.SETTINGS = base / "settings.json"
        config.CLEAN_LOG = base / "cleanup.log"
        for path in (config.INCOMING, config.PRINT_READY, config.ORDERS, config.WORKSPACE):
            path.mkdir(parents=True, exist_ok=True)
        # No model, no file manager, no OS window: these are the server's own boundaries.
        cls.patches = [
            patch.object(media, "detect_faces", lambda body: {"width": 10, "height": 10, "faces": [{"x": 1, "y": 1, "w": 4, "h": 4}]}),
            patch.object(system, "open_folder", lambda path: None),
        ]
        for p in cls.patches:
            p.start()
        cls.server = http_api.http.server.ThreadingHTTPServer(("127.0.0.1", 0), http_api.Handler)
        cls.port = cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        for p in cls.patches:
            p.stop()
        for name, value in cls.saved.items():
            setattr(config, name, value)
        cls.tmp.cleanup()

    # ---- request helpers: return (status, parsed body or raw bytes)
    def call(self, path, method="GET", body=None, headers=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        request = urllib.request.Request(self.base + path, data=data, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                raw = response.read()
                return response.status, self._parse(raw, response.headers.get_content_type())
        except urllib.error.HTTPError as error:
            raw = error.read()
            return error.code, self._parse(raw, error.headers.get_content_type())

    @staticmethod
    def _parse(raw, content_type):
        if content_type == "application/json":
            try:
                return json.loads(raw)
            except ValueError:
                return raw
        return raw

    def expect(self, path, status, method="GET", body=None, contains=None):
        got, payload = self.call(path, method, body)
        self.assertEqual(got, status, f"{method} {path} -> {got}: {payload!r}")
        if contains:
            for key, value in contains.items():
                self.assertEqual(payload[key], value, f"{method} {path} {key}")
        return payload

    def new_order(self):
        payload = self.expect("/api/orders", 201, "POST", {"name": "Contract"})
        return payload["id"]


class ReadRoutes(ApiBase):
    def test_version_and_languages(self):
        self.expect("/api/version", 200)
        status, payload = self.call("/api/version")
        self.assertIsInstance(payload["version"], str)
        payload = self.expect("/api/languages", 200)
        self.assertIn("en", {item["code"] for item in payload["languages"]})

    def test_storage_report_has_every_section(self):
        payload = self.expect("/api/storage", 200)
        self.assertEqual(set(payload), {"orders", "workspace", "incoming", "print_ready", "helper", "settings"})

    def test_orders_list_and_one_order(self):
        ident = self.new_order()
        listed = self.expect("/api/orders", 200)
        self.assertIn(ident, [order["id"] for order in listed])
        one = self.expect(f"/api/orders/{ident}", 200)
        self.assertEqual(one["id"], ident)
        self.assertIn("folder", one)

    def test_bad_order_ids_are_refused_and_missing_orders_are_404(self):
        for bad in ("not-an-id", "20260101", "..%2Forders"):
            self.expect(f"/api/orders/{bad}", 400)
        self.expect("/api/orders/20200101-000000", 404)

    def test_workspace_default_state_and_bad_tab(self):
        for tab, key in (("canvas", "items"), ("passport", "jobs"), ("collage", "photos")):
            payload = self.expect(f"/api/workspace/{tab}", 200)
            self.assertIn(key, payload)
        self.expect("/api/workspace/prints", 400)
        self.expect("/api/workspace/..%2Fcanvas", 400)

    def test_stored_files_traversal_and_missing(self):
        ident = self.new_order()
        uploaded = self.expect(f"/api/orders/{ident}/files?name=x.jpg", 201, "POST", b"photo")
        name = urllib.parse.quote(uploaded["file"])
        status, raw = self.call(f"/orders/{ident}/files/{name}")
        self.assertEqual((status, raw), (200, b"photo"))
        for bad in ("..%2Forder.json", "..", "%2E%2E"):
            self.expect(f"/orders/{ident}/files/{bad}", 400)
        link = config.ORDERS / ident / "files" / "link.jpg"
        link.symlink_to(config.ORDERS / ident / "files" / uploaded["file"])
        self.expect(f"/orders/{ident}/files/link.jpg", 400)
        self.expect(f"/orders/{ident}/files/nope.jpg", 404)
        self.expect("/workspace/canvas/files/nope.jpg", 404)

    def test_config_and_lang_js(self):
        payload = self.expect("/api/config", 200)
        self.assertEqual(set(payload), {"localBg", "faces"})
        status, raw = self.call("/lang.js")
        self.assertEqual(status, 200)
        self.assertIn(b"const STRINGS", raw)

    def test_unknown_api_path_is_not_served_as_static(self):
        status, _ = self.call("/api/nope")
        self.assertEqual(status, 404)


class WriteRoutes(ApiBase):
    def test_focus_and_language(self):
        self.expect("/api/focus", 200, "POST")
        self.expect("/api/language", 200, "POST", {"language": "en"}, {"language": "en"})
        self.expect("/api/language", 400, "POST", {"language": "zz"})
        self.expect("/api/language", 400, "POST", ["en"])
        self.expect("/api/language", 400, "POST", b"not json")

    def test_storage_settings_good_and_bad(self):
        good = {"incoming_days": 7, "orders_days": 0, "print_ready_hours": 12}
        self.expect("/api/storage/settings", 200, "POST", {"auto_clean": good}, {"auto_clean": good})
        self.expect("/api/storage/settings", 400, "POST", {"auto_clean": {"incoming_days": -1, "orders_days": 0, "print_ready_hours": 12}})
        self.expect("/api/storage/settings", 400, "POST", {"auto_clean": {"incoming_days": 1}})
        self.expect("/api/storage/settings", 400, "POST", {"nope": {}})

    def test_storage_clean_good_and_bad(self):
        self.expect("/api/storage/clean", 200, "POST", {"target": "incoming", "days": 0})
        self.expect("/api/storage/clean", 400, "POST", {"target": "elsewhere"})
        self.expect("/api/storage/clean", 400, "POST", {"target": "incoming", "days": -3})
        self.expect("/api/storage/clean", 400, "POST", {"target": "incoming", "extra": 1})

    def test_full_clean_requires_the_exact_confirmation(self):
        self.expect("/api/storage/full-clean", 400, "POST", {"confirm": "yes"})
        self.expect("/api/storage/full-clean", 400, "POST", {})
        payload = self.expect("/api/storage/full-clean", 200, "POST", {"confirm": "everything"})
        self.assertEqual(set(payload), {"deleted_files", "freed_bytes"})

    def test_workspace_state_upload_and_clear(self):
        self.expect("/api/workspace/canvas", 200, "POST", {"items": [{"name": "a"}], "version": 1})
        saved = self.expect("/api/workspace/canvas", 200)
        self.assertEqual(saved["items"], [{"name": "a"}])
        self.expect("/api/workspace/canvas", 400, "POST", ["items"])
        self.expect("/api/workspace/canvas/files?name=a.jpg", 201, "POST", b"x", {"file": "a.jpg"})
        self.expect("/api/workspace/canvas/files?name=..%2Fx", 400, "POST", b"x")
        self.expect("/api/workspace/canvas/clear", 200, "POST")

    def test_order_lifecycle_good_and_bad(self):
        ident = self.new_order()
        self.expect("/api/orders", 400, "POST", {"name": 7})
        self.expect("/api/orders", 400, "POST", ["x"])
        payload = self.expect(f"/api/orders/{ident}/state", 200, "POST",
                              {"name": "Renamed", "state": {"prints": {"items": []}}})
        self.assertEqual(payload["name"], "Renamed")
        self.expect(f"/api/orders/{ident}/state", 400, "POST", {"name": "x"})
        self.expect(f"/api/orders/{ident}/state", 400, "POST", {"name": "x", "state": []})
        self.expect("/api/orders/20200101-000000/state", 404, "POST", {"name": "x", "state": {}})
        self.expect(f"/api/orders/{ident}/files?name=b.jpg", 201, "POST", b"y", {"file": "b.jpg"})
        self.expect(f"/api/orders/{ident}/delete", 200, "POST")
        self.expect(f"/api/orders/{ident}/delete", 404, "POST")

    def test_faces_and_unzip(self):
        payload = self.expect("/api/faces", 200, "POST", b"jpeg-bytes")
        self.assertEqual(payload["width"], 10)

        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("inner/photo.jpg", b"a")
            z.writestr("inner/notes.txt", b"skip")
            z.writestr("__MACOSX/._photo.jpg", b"skip")
            z.writestr("inner/.hidden.jpg", b"skip")
        payload = self.expect("/api/unzip", 200, "POST", archive.getvalue())
        self.assertEqual(payload["files"], ["photo.jpg"])
        self.expect("/api/unzip", 400, "POST", b"not a zip")

    def test_save_open_folder_and_background_removal(self):
        payload = self.expect("/api/save?name=print.jpg&folder=Ella", 200, "POST", b"jpeg")
        self.assertEqual(payload["saved"], "Ella/print.jpg")
        self.expect("/api/open-folder?folder=Ella", 200, "POST")
        with patch.object(media.BACKGROUND_REMOVER, "remove", lambda body: b"png"):
            status, raw = self.call("/api/remove-bg-local", "POST", b"x")
        self.assertEqual((status, raw), (200, b"png"))

    def test_unknown_post_is_404(self):
        self.expect("/api/nope", 404, "POST", {})


class BodyLimits(ApiBase):
    def test_negative_content_length_is_refused_without_hanging(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as conn:
            conn.sendall(b"POST /api/faces HTTP/1.1\r\nHost: x\r\nContent-Length: -1\r\nConnection: close\r\n\r\n")
            reply = conn.recv(200)
        self.assertIn(b"413", reply)

    def test_malformed_content_length_is_refused(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as conn:
            conn.sendall(b"POST /api/faces HTTP/1.1\r\nHost: x\r\nContent-Length: 12x\r\nConnection: close\r\n\r\n")
            reply = conn.recv(200)
        self.assertIn(b"413", reply)

    def test_body_over_the_cap_is_refused(self):
        with patch.object(config, "MAX_BODY", 4):
            self.expect("/api/faces", 413, "POST", b"12345")
            self.expect("/api/faces", 200, "POST", b"1234")


class Helpers(unittest.TestCase):
    def test_content_length_accepts_only_whole_non_negative_numbers(self):
        self.assertEqual(http_api.content_length(None), 0)
        self.assertEqual(http_api.content_length("12"), 12)
        for bad in ("-1", "abc", "1.5"):
            with self.assertRaises(ValueError):
                http_api.content_length(bad)


if __name__ == "__main__":
    unittest.main(verbosity=1)
