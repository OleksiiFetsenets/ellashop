# Server-side translations: the same ids and %1$s placeholders as the browser, merged from
# lang/en/*.json plus the chosen language. The language folder and the settings reader are injected by
# server.py, so this module owns no paths.

import json
import re

LANG_DIR = None
_read_settings = lambda: {}


def configure(static_dir, read_settings):
    """Point the catalogue at this install's language folder and settings reader (server.py calls this)."""
    global LANG_DIR, _read_settings
    LANG_DIR, _read_settings = static_dir / "lang", read_settings
# Language folder names such as "en" or "pt-BR".
LANG_CODE = re.compile(r"[a-z]{2}(-[A-Za-z]{2,4})?")


def ui_language():
    """The UI language from settings.json ("language"), English when unset or not installed."""
    try:
        lang = str(_read_settings().get("language") or "en")
    except (ValueError, json.JSONDecodeError):
        return "en"
    return lang if LANG_CODE.fullmatch(lang) and (LANG_DIR / lang).is_dir() else "en"


def ui_languages():
    languages = []
    for folder in LANG_DIR.iterdir():
        if not folder.is_dir() or not LANG_CODE.fullmatch(folder.name) or not any(folder.glob("*.json")):
            continue
        name = None
        for file in sorted(folder.glob("*.json")):
            name = json.loads(file.read_text(encoding="utf-8")).get("language_name", name)
        languages.append({"code": folder.name, "name": name if isinstance(name, str) and name else folder.name})
    return sorted(languages, key=lambda item: (item["code"] != "en", item["name"]))


def ui_strings(lang):
    """Merge lang/en/*.json, then overlay lang/<lang>/*.json; untranslated ids fall back to English."""
    strings = {}
    for code in dict.fromkeys(["en", lang]):
        for file in sorted((LANG_DIR / code).glob("*.json")):
            strings.update(json.loads(file.read_text(encoding="utf-8")))
    return strings


def tr(id, *args):
    """Server-side t(): the same ids and %1$s placeholders as the browser."""
    strings = ui_strings(ui_language())
    text = strings.get(id, id)
    if isinstance(text, dict):
        text = text.get("one" if args and args[0] == 1 else "other", id)

    def fill(m):
        i = int(m[1] or 1) - 1
        if m[3] == "%":
            return "%"
        if i >= len(args):
            return m[0]
        if m[3] == "d":
            return str(round(float(args[i])))
        return f"{float(args[i]):.{int(m[2])}f}" if m[3] == "f" and m[2] else str(args[i])
    text = re.sub(r"%(?:(\d+)\$)?(?:\.(\d+))?([sdf%])", fill, text)
    if strings.get("language_direction") == "rtl":  # same left-to-right isolation of sizes/ranges as i18n.js
        text = re.sub(r"\d+(?:\.\d+)?%?(?:\s*[×–:/-]\s*\d+(?:\.\d+)?%?)+", lambda m: "\u2066" + m[0] + "\u2069", text)
    return text
