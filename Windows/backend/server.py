#!/usr/bin/env python3
"""
Windows/backend/server.py

Local Loopback REST API Server entry point & backward-compatible facade for LocalShelf Windows (v1.4.0).
Zero external pip networking dependencies (uses standard library http.server).
Runs strictly on 127.0.0.1:48201 for secure communication with Electron/browser frontend.
"""

import logging
import os
import platform
import signal
import sys
import threading
from http.server import ThreadingHTTPServer

# Guard against Windows WMI deadlocks in Python 3.13+ platform.uname() before importing onnxruntime
if sys.platform == "win32" and hasattr(platform, "_wmi"):
    platform._wmi = None

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

logging.basicConfig(
    level=logging.INFO,
    format="[LocalShelf] %(levelname)s %(name)s: %(message)s",
)

from core.library_scanner import (  # noqa: E402
    SUBPROCESS_FLAGS,
    media_url,
    resource_id,
    stable_id,
    thumb_url,
)
from api.router import make_handler  # noqa: E402
from api.state import AppState, FIXTURES_DIR, VERSION  # noqa: E402

# Singleton runtime state (respects LOCALSHELF_CATALOG_DIR for isolated test suites)
_env_catalog_dir = os.environ.get("LOCALSHELF_CATALOG_DIR") or None
app_state = AppState(catalog_dir=_env_catalog_dir, fixtures_dir=FIXTURES_DIR)

# Explicit backward-compatibility bindings required by test_localshelf.py & external tooling
storage_mgr = app_state.storage_mgr
db_path = app_state.db_path
thumb_dir = app_state.thumb_dir
upload_dir = app_state.upload_dir
subcache_dir = app_state.subcache_dir
backup_dir = app_state.backup_dir
catalog_db = app_state.catalog_db
photo_engine = app_state.photo_engine
media_parser = app_state.media_parser
scanner = app_state.scanner
transcoder = app_state.transcoder
network_mgr = app_state.network_mgr
classifier = app_state.classifier
classifier_error = app_state.classifier_error
classifier_lock = app_state.classifier_lock
bird_batch = app_state.bird_batch
FIXTURE_PHOTOS = app_state.fixture_photos
refresh_personal_prototypes = app_state.refresh_personal_prototypes

LocalShelfAPIHandler = make_handler(app_state)


def run_server(port: int = 48201) -> None:
    server = ThreadingHTTPServer(("127.0.0.1", port), LocalShelfAPIHandler)
    server.daemon_threads = True
    app_state._httpd = server

    def _handle_signal(_signum, _frame):
        app_state.request_server_shutdown()

    if threading.current_thread() is threading.main_thread():
        for sig_name in ("SIGINT", "SIGTERM"):
            sig = getattr(signal, sig_name, None)
            if sig is not None:
                try:
                    signal.signal(sig, _handle_signal)
                except (OSError, ValueError):
                    pass

    threading.Thread(target=app_state.prewarm_caches, daemon=True, name="cache-prewarm").start()
    print(f"LocalShelf Windows Engine v{VERSION} listening on http://127.0.0.1:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        app_state.shutdown()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 48201
    run_server(port)
