# Unit tests for the two extracted server modules: app/server_i18n.py and app/media.py.
# No network and no model file: only their catalogue merge, placeholder filling and configuration seam.

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "app"))

import media  # noqa: E402
import server_i18n  # noqa: E402


class Catalogue(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server_i18n.configure(ROOT / "app" / "static", lambda: {"language": "en"})

    def test_english_text_is_used_and_unknown_ids_passed_through(self):
        self.assertEqual(server_i18n.ui_language(), "en")
        self.assertIn("request body", server_i18n.tr("server_body_too_large"))
        self.assertEqual(server_i18n.tr("no_such_key"), "no_such_key")

    def test_placeholders_fill_by_position_and_count(self):
        text = server_i18n.tr("server_days_integer_range", 1, 7)
        self.assertIn("1", text)
        self.assertIn("7", text)

    def test_language_falls_back_to_english_when_not_installed(self):
        server_i18n.configure(ROOT / "app" / "static", lambda: {"language": "zz"})
        self.assertEqual(server_i18n.ui_language(), "en")
        server_i18n.configure(ROOT / "app" / "static", lambda: {"language": "en"})

    def test_language_list_includes_the_shipped_catalogues(self):
        codes = {item["code"] for item in server_i18n.ui_languages()}
        self.assertTrue({"en", "he", "ru", "uk"} <= codes, codes)

    def test_untranslated_key_falls_back_to_the_english_file(self):
        en = server_i18n.ui_strings("en")
        other = server_i18n.ui_strings("he")
        self.assertEqual(set(en) - set(other), set())


class MediaConfig(unittest.TestCase):
    def test_configure_sets_the_model_path_and_translator(self):
        with tempfile.TemporaryDirectory() as app_dir:
            media.configure(Path(app_dir), 7, lambda text: f"t:{text}")
            self.assertEqual(media.FACE_MODEL, Path(app_dir) / "models" / "face_detection_yunet_2023mar.onnx")
            self.assertEqual(media.BG_IDLE_SECONDS, 7)
            self.assertEqual(media._translate("x"), "t:x")

    def test_detect_faces_rejects_a_non_image_with_the_translated_message(self):
        with tempfile.TemporaryDirectory() as app_dir:
            media.configure(Path(app_dir), 120, lambda text: "translated")
            with self.assertRaises(ValueError) as caught:
                media.detect_faces(b"definitely not an image")
            self.assertEqual(str(caught.exception), "translated")


if __name__ == "__main__":
    unittest.main(verbosity=1)
