"""Cached GitHub update check for the local server.

Owns: the update cache, its lock, and the background refresh policy (at most once an hour).
Must not: install updates, touch HTTP responses or storage; the route in http_api and update.py do that.
Callers: http_api (/api/version, /api/update) and app.prepare.
"""

import json
import threading
import time

import update
from . import config

# Cached result of the update check, refreshed in the background at most once an hour (see update_status).
UPDATE_CACHE = {"value": {"enabled": False}, "checked": 0}
UPDATE_LOCK = threading.Lock()


# GitHub repo ("owner/name") from app/update.json; empty means update checks are off.
def update_repo():
    repo_file = config.APP / "update.json"
    if not repo_file.is_file():
        return ""
    return json.loads(repo_file.read_text(encoding="utf-8")).get("repo", "")


def refresh_update():
    try:
        repo = update_repo()
        result = update.check(repo) if repo else {"enabled": False}
    except Exception as error:
        result = {"error": str(error)}
    with UPDATE_LOCK:
        UPDATE_CACHE.update(value=result, checked=time.time())


def update_status():
    with UPDATE_LOCK:
        result = UPDATE_CACHE["value"]
        stale = time.time() - UPDATE_CACHE["checked"] >= 3600
        if stale:
            UPDATE_CACHE["checked"] = time.time()
    if stale:
        threading.Thread(target=refresh_update, daemon=True).start()
    return result
