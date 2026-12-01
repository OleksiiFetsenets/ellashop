"""Storage scanning, reporting and deletion.

Owns: file scans, storage totals, removal log, age-based clean, full clean, and the automatic-clean job.
Must not: read HTTP requests, write settings (settings.py does), or resolve names/paths (storage.py does).
Callers: http_api (/api/storage, cleanup routes), app.prepare, and tests.
"""

import os
import shutil
import time
from datetime import datetime
from pathlib import Path

import media
import server_i18n
from . import config, settings, storage


# Walk storage without following linked directories so cleanup stays within its root.
def scanned_files(root):
    """Yield regular files below root without following any symbolic link."""
    if root.is_symlink() or not root.is_dir():
        return
    stack = [root]
    while stack:
        folder = stack.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                if entry.is_symlink():
                    continue
                if entry.is_dir(follow_symlinks=False):
                    stack.append(Path(entry.path))
                elif entry.is_file(follow_symlinks=False):
                    stat = entry.stat(follow_symlinks=False)
                    yield Path(entry.path), stat.st_size, stat.st_mtime


# Counts files, bytes and photos (by extension) under root.
def file_stats(root):
    files = list(scanned_files(root))
    return {"files": len(files), "bytes": sum(size for _, size, _ in files),
            "photos": sum(path.suffix.lower() in config.IMAGE_EXT for path, _, _ in files)}


# Report storage totals and per-order details for the settings panel.
def storage_data():
    orders = []
    if config.ORDERS.is_dir() and not config.ORDERS.is_symlink():
        for path in config.ORDERS.iterdir():
            if path.is_symlink() or not path.is_dir() or not config.ORDER_ID.fullmatch(path.name):
                continue
            try:
                data = storage.order_data(path.name)
            except (ValueError, FileNotFoundError):
                continue
            orders.append(storage.order_summary(data) | file_stats(path))
    # Newest first.
    orders.sort(key=lambda item: (datetime.fromisoformat(item["updated"]).timestamp(), item["id"]), reverse=True)
    workspace = {}
    for tab in ("canvas", "passport", "collage"):
        try:
            workspace[tab] = file_stats(storage.workspace_path(tab))
        except ValueError:  # A linked workspace is never traversed.
            workspace[tab] = {"files": 0, "bytes": 0, "photos": 0}
    incoming_items = [{"name": path.name, "bytes": size, "mtime": mtime}
                      for path, size, mtime in scanned_files(config.INCOMING)]
    folders = []
    if config.PRINT_READY.is_dir() and not config.PRINT_READY.is_symlink():
        loose = []
        with os.scandir(config.PRINT_READY) as entries:
            for entry in entries:
                if entry.is_symlink():
                    continue
                path = Path(entry.path)
                if entry.is_dir(follow_symlinks=False):
                    items = [{"name": str(file.relative_to(path)), "bytes": size, "mtime": mtime}
                             for file, size, mtime in scanned_files(path)]
                    folders.append({"name": path.name, "files": len(items),
                                    "bytes": sum(item["bytes"] for item in items),
                                    "newest": max((item["mtime"] for item in items), default=None),
                                    "items": items})
                elif entry.is_file(follow_symlinks=False):
                    stat = entry.stat(follow_symlinks=False)
                    loose.append({"name": path.name, "bytes": stat.st_size, "mtime": stat.st_mtime})
        # Files directly in print_ready (saved without an order folder) are shown as one pseudo-folder.
        if loose:
            folders.append({"name": "(loose files)", "files": len(loose),
                            "bytes": sum(item["bytes"] for item in loose),
                            "newest": max(item["mtime"] for item in loose), "items": loose})
    folders.sort(key=lambda item: item["name"])
    return {"orders": {"items": orders, "files": sum(item["files"] for item in orders),
                       "photos": sum(item["photos"] for item in orders),
                       "bytes": sum(item["bytes"] for item in orders)},
            "workspace": workspace,
            "incoming": {"files": len(incoming_items), "bytes": sum(item["bytes"] for item in incoming_items),
                         "oldest": min((item["mtime"] for item in incoming_items), default=None),
                         "items": incoming_items},
            "print_ready": {"files": sum(item["files"] for item in folders),
                            "bytes": sum(item["bytes"] for item in folders), "folders": folders},
            "helper": {"running": media.BACKGROUND_REMOVER.proc is not None and media.BACKGROUND_REMOVER.proc.is_alive()},
            "settings": {"auto_clean": settings.auto_clean_settings()}}


# Remove an order folder; returns its file stats for the totals.
def delete_order(ident):
    path = storage.order_path(ident)
    storage.order_data(ident)
    result = file_stats(path)
    shutil.rmtree(path)
    return result


def log_cleanup(reason, target, path, size, mtime):
    """Append one deleted file to photos/cleanup.log (kept under ~1 MB by dropping the oldest half)."""
    try:
        if config.CLEAN_LOG.exists() and config.CLEAN_LOG.stat().st_size > 1_000_000:
            lines = config.CLEAN_LOG.read_text(encoding="utf-8").splitlines(keepends=True)
            config.CLEAN_LOG.write_text("".join(lines[len(lines) // 2:]), encoding="utf-8")
        age = (time.time() - mtime) / 3600
        with config.CLEAN_LOG.open("a", encoding="utf-8") as log:
            log.write(f"{datetime.now():%Y-%m-%d %H:%M:%S}\t{reason}\t{target}\t{path}\t{size / 1024 ** 2:.1f} MB\t{age:.1f} h old\n")
    except OSError:  # logging must never block the clean-up itself
        pass


# Apply age limits to the selected storage area, preserving a nominated order.
# Log each deletion and remove only empty finished-output folders.
def clean_storage(target, days=None, keep=None, hours=None, reason="manual"):
    if target not in ("orders", "incoming", "print_ready"):
        raise ValueError(server_i18n.tr('server_invalid_cleanup_target'))
    # Automatic print_ready cleaning passes hours; everything else passes days. Cutoff is a Unix time.
    if hours is not None:
        settings.clean_days(hours, 1, settings.AUTO_CLEAN_LIMITS["print_ready_hours"], "hours")
        cutoff = time.time() - hours * 3600
    else:
        # Defaults when no age is given.
        if days is None:
            days = {"orders": 14, "incoming": 0, "print_ready": 30}[target]
        settings.clean_days(days, 1 if target == "print_ready" else 0)
        cutoff = time.time() - days * 86400
    if keep is not None and (target != "orders" or not isinstance(keep, str) or not config.ORDER_ID.fullmatch(keep)):
        raise ValueError(server_i18n.tr('server_invalid_kept_order'))
    removed = {"deleted_files": 0, "freed_bytes": 0}
    if target == "orders":
        for item in storage_data()["orders"]["items"]:
            if item["id"] == keep or datetime.fromisoformat(item["updated"]).timestamp() >= cutoff:
                continue
            stats = delete_order(item["id"])
            log_cleanup(reason, target, f"order {item['folder']} ({stats['files']} files)", stats["bytes"],
                        datetime.fromisoformat(item["updated"]).timestamp())
            removed["deleted_files"] += stats["files"]
            removed["freed_bytes"] += stats["bytes"]
        return removed
    root = config.INCOMING if target == "incoming" else config.PRINT_READY
    for path, size, mtime in scanned_files(root):
        # Incoming with days == 0 means delete everything regardless of age.
        if (target == "incoming" and days == 0) or mtime < cutoff:
            path.unlink()
            log_cleanup(reason, target, path.relative_to(root), size, mtime)
            removed["deleted_files"] += 1
            removed["freed_bytes"] += size
    if target == "print_ready":
        remove_empty_folders(root)
    return removed


# Remove folders left empty under root (deepest first); root itself stays.
def remove_empty_folders(root):
    if root.is_dir() and not root.is_symlink():
        for folder, _, _ in os.walk(root, topdown=False, followlinks=False):
            if Path(folder) != root and not Path(folder).is_symlink():
                try:
                    Path(folder).rmdir()
                except OSError:  # New files or retained files keep the folder.
                    pass


# Clear every working and finished photo, including all persistent workspaces.
# Keep the deletion log and return totals for the confirmation flow.
def full_clean():
    """Delete everything the shop produced: incoming, every Prints order, workspaces, and finished files."""
    removed = {"deleted_files": 0, "freed_bytes": 0}

    def add(result):
        for field in removed:
            removed[field] += result[field]

    add(clean_storage("incoming", 0, reason="full"))
    add(clean_storage("orders", 0, reason="full"))
    for path, size, mtime in scanned_files(config.PRINT_READY):
        path.unlink()
        log_cleanup("full", "print_ready", path.relative_to(config.PRINT_READY), size, mtime)
        add({"deleted_files": 1, "freed_bytes": size})
    remove_empty_folders(config.PRINT_READY)
    with config.ORDER_LOCK:
        for tab in ("canvas", "passport", "collage"):
            path = storage.workspace_path(tab)
            if not path.exists():
                continue
            if (path / "files").is_symlink() or (path / "state.json").is_symlink():
                raise ValueError(server_i18n.tr('server_invalid_workspace_path'))
            files = scanned_files(path / "files") if (path / "files").is_dir() else []
            for file, size, mtime in files:
                log_cleanup("full", f"{tab} workspace", file.name, size, mtime)
                add({"deleted_files": 1, "freed_bytes": size})
            shutil.rmtree(path)
    return removed


# Read current retention settings and keep the newest order during scheduled cleanup.
def run_auto_clean():
    settings_values = settings.auto_clean_settings()
    # Items are sorted newest first, so the first one is the order in use: never auto-delete it.
    latest = next(iter(storage_data()["orders"]["items"]), None) if settings_values["orders_days"] else None
    removed = {"deleted_files": 0, "freed_bytes": 0}
    for target, key in (("incoming", "incoming_days"), ("orders", "orders_days"),
                        ("print_ready", "print_ready_hours")):
        if settings_values[key]:
            keep = latest["id"] if target == "orders" and latest else None
            if key.endswith("_hours"):
                result = clean_storage(target, keep=keep, hours=settings_values[key], reason="auto")
            else:
                result = clean_storage(target, settings_values[key], keep, reason="auto")
            for field in removed:
                removed[field] += result[field]
    return removed
