"""Machine settings and retention policy.

Owns: reading/writing app/settings.json, language selection helpers, auto-clean defaults and validation.
Must not: scan storage, delete files, serve HTTP, or cache paths; every read goes through config.SETTINGS.
Callers: http_api (/api/language, /api/storage/settings), cleanup (retention), and __init__ (server_i18n).
"""

import json

import server_i18n
from . import config, storage

# Finished files are kept in hours (print them the same day), the working folders in days. 0 = off.
AUTO_CLEAN_DEFAULTS = {"incoming_days": 7, "orders_days": 0, "print_ready_hours": 12}
AUTO_CLEAN_LIMITS = {"incoming_days": 3650, "orders_days": 3650, "print_ready_hours": 87600}
AUTO_CLEAN_EVERY = 3600  # seconds between automatic clean-ups while the app is open


# Accept only a whole number in range (bool and float are rejected); `unit` only picks the error text.
def clean_days(value, minimum=0, maximum=3650, unit="days"):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(server_i18n.tr('server_hours_integer_range' if unit == 'hours' else 'server_days_integer_range', minimum, maximum))
    return value


def auto_clean_value(key, value):
    return clean_days(value, 0, AUTO_CLEAN_LIMITS[key], "hours" if key.endswith("_hours") else "days")


# Retention settings from app/settings.json, defaults for missing keys; 0 turns a rule off.
def auto_clean_settings():
    path = config.SETTINGS
    if path.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_settings_path'))
    if not path.exists():
        return AUTO_CLEAN_DEFAULTS.copy()
    data = json.loads(path.read_text(encoding="utf-8"))
    settings = data.get("auto_clean", {})
    if not isinstance(settings, dict):
        raise ValueError(server_i18n.tr('server_invalid_auto_clean_settings'))
    return {key: auto_clean_value(key, settings.get(key, default)) for key, default in AUTO_CLEAN_DEFAULTS.items()}


def read_settings():
    path = config.SETTINGS
    if path.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_settings_path'))
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def write_settings(**changes):
    """Update keys in app/settings.json, keeping the others."""
    try:
        data = read_settings()
    except (ValueError, json.JSONDecodeError):
        data = {}
    data.update(changes)
    storage.write_state(config.SETTINGS.parent, config.SETTINGS.name, data)


def save_auto_clean_settings(settings):
    if not isinstance(settings, dict) or set(settings) != set(AUTO_CLEAN_DEFAULTS):
        raise ValueError(server_i18n.tr('server_expected_settings', ', '.join(AUTO_CLEAN_DEFAULTS)))
    settings = {key: auto_clean_value(key, settings[key]) for key in AUTO_CLEAN_DEFAULTS}
    if config.SETTINGS.is_symlink():
        raise ValueError(server_i18n.tr('server_invalid_settings_path'))
    write_settings(auto_clean=settings)
    return settings
