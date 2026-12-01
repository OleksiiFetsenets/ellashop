# Unit tests for the server package's pure helpers (app/serverlib/). No HTTP, no network, temp data dir only.
# Run: app/.venv/bin/python3 tests/unit/test_server.py   (also called by tests/ui_test.sh)

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
# Importing the server must not touch the developer's photos/: point it at a throw-away folder first.
DATA = tempfile.TemporaryDirectory()
os.environ["ELLASHOP_DATA"] = DATA.name
sys.path.insert(0, str(ROOT / "app"))

import serverlib  # noqa: E402
from serverlib import config, http_api, settings, storage, system  # noqa: E402


class Storage(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def test_safe_name_strips_folders_and_unusual_characters(self):
        self.assertEqual(storage.safe_name("../../etc/passwd"), "passwd")
        self.assertEqual(storage.safe_name("a b?.jpg"), "a b_.jpg")
        self.assertEqual(storage.safe_name(""), "photo.jpg")
        # A name that is only separators still cannot leave the folder.
        self.assertNotIn("/", storage.safe_name("../.."))

    def test_unique_path_never_overwrites(self):
        first = storage.unique_path(self.folder, "a.jpg")
        self.assertEqual(first.name, "a.jpg")
        first.write_bytes(b"1")
        second = storage.unique_path(self.folder, "a.jpg")
        self.assertEqual(second.name, "a_2.jpg")
        second.write_bytes(b"2")
        self.assertEqual(storage.unique_path(self.folder, "a.jpg").name, "a_3.jpg")

    def test_write_state_round_trips_and_leaves_no_temp_files(self):
        storage.write_state(self.folder, "state.json", {"items": [1, 2], "name": "héllo"})
        self.assertEqual(json.loads((self.folder / "state.json").read_text(encoding="utf-8")),
                         {"items": [1, 2], "name": "héllo"})
        self.assertEqual([p.name for p in self.folder.iterdir() if p.name.startswith(".state-")], [])

    def test_with_version_stamps_without_mutating_the_caller(self):
        state = {"items": []}
        stamped = storage.with_version(state)
        self.assertEqual(stamped, {"items": [], "version": config.STATE_VERSION})
        self.assertEqual(state, {"items": []})

    def test_stamped_state_round_trips_through_write_state(self):
        storage.write_state(self.folder, "state.json", storage.with_version({"items": [1]}))
        self.assertEqual(json.loads((self.folder / "state.json").read_text(encoding="utf-8")),
                         {"items": [1], "version": config.STATE_VERSION})

    def test_write_state_refuses_a_missing_folder(self):
        with self.assertRaises(FileNotFoundError):
            storage.write_state(self.folder / "nope", "state.json", {})


class Orders(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.old_orders = config.ORDERS
        config.ORDERS = Path(self.tmp.name)
        self.addCleanup(setattr, config, "ORDERS", self.old_orders)

    def test_order_path_accepts_only_real_ids(self):
        path = storage.order_path("20260101-120000")
        self.assertEqual(path.name, "20260101-120000")
        self.assertEqual(storage.order_path("20260101-120000-2").name, "20260101-120000-2")
        for bad in ("..", "../orders", "20260101", "20260101-120000/x", "2026011-120000"):
            with self.assertRaises(ValueError, msg=bad):
                storage.order_path(bad)

    def test_order_path_refuses_a_symlinked_order(self):
        target = Path(self.tmp.name) / "elsewhere"
        target.mkdir()
        (Path(self.tmp.name) / "20260101-120000").symlink_to(target)
        with self.assertRaises(ValueError):
            storage.order_path("20260101-120000")

    def test_order_data_validates_before_reading(self):
        with self.assertRaises(ValueError):
            storage.order_data("../x")
        with self.assertRaises(FileNotFoundError):
            storage.order_data("20260101-120000")

    def test_order_summary_counts_prints_and_names_the_folder(self):
        summary = storage.order_summary({"id": "20260101-120000", "name": "", "created": "c", "updated": "u",
                                         "state": {"prints": {"items": [{}, {}]}}})
        self.assertEqual(summary["counts"], {"prints": 2})
        self.assertEqual(summary["folder"], "2026-01-01_12-00")
        named = storage.order_summary({"id": "20260101-120000", "name": "Ella", "created": "c", "updated": "u",
                                       "state": {"prints": None}})
        self.assertEqual(named["folder"], "Ella")
        self.assertEqual(named["counts"], {"prints": 0})


class Workspace(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.old = config.WORKSPACE
        config.WORKSPACE = Path(self.tmp.name)
        self.addCleanup(setattr, config, "WORKSPACE", self.old)

    def test_workspace_path_accepts_the_three_tabs_only(self):
        for tab in ("canvas", "passport", "collage"):
            self.assertEqual(storage.workspace_path(tab).name, tab)
        for bad in ("prints", "../canvas", "", "Canvas"):
            with self.assertRaises(ValueError, msg=bad):
                storage.workspace_path(bad)

    def test_workspace_path_refuses_symlinks(self):
        target = Path(self.tmp.name) / "elsewhere"
        target.mkdir()
        (Path(self.tmp.name) / "canvas").symlink_to(target)
        with self.assertRaises(ValueError):
            storage.workspace_path("canvas")


class StoredFiles(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.order = Path(self.tmp.name)
        (self.order / "files").mkdir()
        (self.order / "files" / "photo.jpg").write_bytes(b"x")

    def test_stored_file_returns_a_real_file(self):
        self.assertEqual(storage.stored_file(self.order, "photo.jpg").name, "photo.jpg")
        self.assertEqual(storage.stored_file(self.order, "photo%2Ejpg").name, "photo.jpg")

    def test_stored_file_refuses_traversal_and_symlinks(self):
        for bad in ("../order.json", "..", ".", "sub/photo.jpg", "photo.jpg%00"):
            with self.assertRaises(ValueError, msg=bad):
                storage.stored_file(self.order, bad)
        (self.order / "files" / "link.jpg").symlink_to(self.order / "files" / "photo.jpg")
        with self.assertRaises(ValueError):
            storage.stored_file(self.order, "link.jpg")

    def test_stored_file_reports_a_missing_photo(self):
        with self.assertRaises(FileNotFoundError):
            storage.stored_file(self.order, "nope.jpg")


class RequestBody(unittest.TestCase):
    def test_content_length_accepts_missing_and_whole_numbers(self):
        self.assertEqual(http_api.content_length(None), 0)
        self.assertEqual(http_api.content_length(""), 0)
        self.assertEqual(http_api.content_length("12"), 12)

    def test_content_length_refuses_negative_and_malformed(self):
        for bad in ("-1", "abc", "1.5", "12x"):
            with self.assertRaises(ValueError, msg=bad):
                http_api.content_length(bad)


class OpenFolder(unittest.TestCase):
    def test_focus_existing_raises_a_finder_window(self):
        focused = SimpleNamespace(stdout="focused\n", returncode=0)
        with patch.object(system.sys, "platform", "darwin"), patch.object(system.subprocess, "run", return_value=focused):
            self.assertTrue(system.focus_existing("/tmp"))

    def test_focus_existing_reports_when_no_window_is_open(self):
        missing = SimpleNamespace(stdout="missing\n", returncode=0)
        with patch.object(system.sys, "platform", "darwin"), patch.object(system.subprocess, "run", return_value=missing):
            self.assertFalse(system.focus_existing("/tmp"))

    def test_open_folder_opens_nothing_when_the_window_was_raised(self):
        with patch.object(system, "focus_existing", return_value=True), patch.object(system.subprocess, "Popen") as popen:
            system.open_folder("/tmp")
            popen.assert_not_called()

    def test_open_folder_opens_the_folder_when_no_window_exists(self):
        with patch.object(system, "focus_existing", return_value=False), \
             patch.object(system.sys, "platform", "darwin"), patch.object(system.subprocess, "Popen") as popen:
            system.open_folder("/tmp")
            popen.assert_called_once_with(["open", "/tmp"])


class Settings(unittest.TestCase):
    def test_clean_days_accepts_whole_numbers_in_range(self):
        self.assertEqual(settings.clean_days(0), 0)
        self.assertEqual(settings.clean_days(3650), 3650)
        for bad in (-1, 3651, 1.5, "7", True, None):
            with self.assertRaises(ValueError, msg=bad):
                settings.clean_days(bad)

    def test_tr_reads_the_catalogue_and_fills_placeholders(self):
        self.assertTrue(serverlib.ui_language() in {"en", "he", "ru", "uk"})
        self.assertNotEqual(serverlib.tr("server_body_too_large"), "server_body_too_large")
        self.assertIn("1", serverlib.tr("server_days_integer_range", 1, 7))
        self.assertIn("7", serverlib.tr("server_days_integer_range", 1, 7))

    def test_ui_strings_falls_back_to_english(self):
        en = serverlib.ui_strings("en")
        self.assertIn("server_body_too_large", en)
        # A language folder without a key keeps the English text.
        every = serverlib.ui_strings("he")
        self.assertEqual(set(en) - set(every), set())


if __name__ == "__main__":
    unittest.main(verbosity=1)
