"""Ellashop local server package.

Owns: the public server surface used by app/server.py, desktop.py and tests.
Must not: contain logic; this file only configures the extracted modules and re-exports their names.
Layering: config <- storage/settings/updates/system <- cleanup <- http_api <- app.
"""

import media
import server_i18n

from . import config, settings, storage, cleanup, updates, system, http_api, app

# The extracted modules take their paths and translations from here, so their tests need no data folder.
server_i18n.configure(config.STATIC, settings.read_settings)
media.configure(config.APP, config.BG_IDLE_SECONDS, server_i18n.tr)

from .config import (  # noqa: E402
    PORT, APP, STATIC, SETTINGS, ROOT, DATA, INCOMING, PRINT_READY, ORDERS, WORKSPACE,
    ORDER_ID, ORDER_LOCK, OPEN_FOLDER_LOCK, MAX_BODY, STATE_VERSION, IMAGE_EXT,
    BG_IDLE_SECONDS, FACE_MODEL, FACE_LOCK, FACE_DETECTOR, CLEAN_LOG,
)
from .storage import (  # noqa: E402
    safe_name, unique_path, order_folder, order_path, order_data, order_summary,
    with_version, write_state, write_order, workspace_path, stored_file, upload_file,
    local_fonts, workspace_data,
)
from .settings import (  # noqa: E402
    AUTO_CLEAN_DEFAULTS, AUTO_CLEAN_LIMITS, AUTO_CLEAN_EVERY,
    clean_days, auto_clean_value, auto_clean_settings, read_settings,
    write_settings, save_auto_clean_settings,
)
from .cleanup import (  # noqa: E402
    scanned_files, file_stats, storage_data, delete_order, log_cleanup,
    clean_storage, remove_empty_folders, full_clean, run_auto_clean,
)
from .updates import UPDATE_CACHE, UPDATE_LOCK, update_repo, refresh_update, update_status  # noqa: E402
from .system import (  # noqa: E402
    FINDER_FOCUS, EXPLORER_FOCUS, focus_existing, open_folder, schedule_restart,
)
from .http_api import Handler, content_length  # noqa: E402
from .app import (  # noqa: E402
    prepare, auto_clean_once, auto_clean_loop, Server, make_server,
    connect_existing, acquire_server, main,
)

tr = server_i18n.tr
ui_language = server_i18n.ui_language
ui_languages = server_i18n.ui_languages
ui_strings = server_i18n.ui_strings
detect_faces = media.detect_faces
BACKGROUND_REMOVER = media.BACKGROUND_REMOVER
