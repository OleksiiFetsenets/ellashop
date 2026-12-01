"""Process bootstrap for the local Ellashop server.

Owns: data-folder preparation, the hourly auto-clean thread, the threaded HTTP server, port acquisition,
existing-instance focus, and the main serve loop.
Must not: contain routes, storage rules or settings validation; it only wires the modules together.
Callers: app/server.py (entry point) and desktop.py through the serverlib facade.
"""

import http.server
import json
import multiprocessing
import os
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser

import media
from . import cleanup, config, http_api, settings, updates


# Startup: update check in the background, data folders, one clean-up now and an hourly loop.
def prepare():
    """Initialize the data folders and run the existing startup cleanup."""
    threading.Thread(target=updates.refresh_update, daemon=True).start()
    config.INCOMING.mkdir(parents=True, exist_ok=True)
    config.PRINT_READY.mkdir(parents=True, exist_ok=True)
    auto_clean_once()
    threading.Thread(target=auto_clean_loop, daemon=True).start()


def auto_clean_once():
    try:  # a broken settings.json or locked file must never stop the shop from starting
        cleaned = cleanup.run_auto_clean()
        print(f"Auto-clean: removed {cleaned['deleted_files']} files ({cleaned['freed_bytes'] / 1024 ** 2:.1f} MB)")
    except Exception as e:
        print(f"Auto-clean skipped: {e}")


# Run retention cleanup at startup and on the hourly schedule.
def auto_clean_loop():
    """Repeat the automatic clean-up every hour while the app stays open (shops run it all day)."""
    while True:
        time.sleep(settings.AUTO_CLEAN_EVERY)
        auto_clean_once()


# ThreadingHTTPServer: each request gets its own thread, so a slow cutout does not block the UI.
class Server(http.server.ThreadingHTTPServer):
    # The stdlib default accept queue is 5, but a browser opens 6 sockets per origin and a page load
    # bursts dozens of asset requests; the overflow is reset (Chrome logs ERR_CONNECTION_RESET).
    request_queue_size = 128


def make_server(port):
    """Create a loopback-only server; port 0 asks the OS for a free port."""
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    return Server(("127.0.0.1", port), http_api.Handler)


# Ask an already running instance to show its desktop window.
def connect_existing(port):
    """Focus a running Ellashop on this port, if there is one."""
    base = f"http://127.0.0.1:{port}"
    try:
        with urllib.request.urlopen(base + "/api/version", timeout=1) as response:
            payload = json.load(response)
            if not isinstance(payload, dict) or not isinstance(payload.get("version"), str):
                return False
        request = urllib.request.Request(base + "/api/focus", data=b"", method="POST")
        with urllib.request.urlopen(request, timeout=1) as response:
            return response.status == 200
    except (OSError, ValueError, urllib.error.URLError, json.JSONDecodeError):
        return False


# Reuse an existing local instance when the port is already occupied.
def acquire_server(port=config.PORT):
    """Return (server, already_running), choosing a free port after a collision."""
    try:
        return make_server(port), False
    # Port busy: if it is another Ellashop, just focus it; otherwise use any free port.
    except OSError:
        if connect_existing(port):
            return None, True
        return make_server(0), False


# Prepare storage, start periodic cleanup, and serve the local application.
def main():
    multiprocessing.freeze_support()
    httpd, already_running = acquire_server()
    if already_running:
        return
    with httpd:
        prepare()
        url = f"http://127.0.0.1:{httpd.server_port}"
        httpd.focus_hook = lambda: webbrowser.open(url)
        print(f"Ellashop running at {url}  (close this window or Ctrl+C to stop)")
        webbrowser.open(url)
        try:
            httpd.serve_forever()
        finally:
            media.BACKGROUND_REMOVER.stop()
    # Set by system.schedule_restart after an update: start the new code in place of this process.
    if getattr(httpd, "restart_requested", False):
        os.execv(sys.executable, [sys.executable] + sys.argv)
