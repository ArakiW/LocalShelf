#!/usr/bin/env python3
"""
Windows/backend/api/http_utils.py

HTTP security validation, CORS, Range streaming, safe body/query parsing,
and Windows-safe timestamp helpers for LocalShelf Windows (v1.4.0).
"""

import json
import math
import mimetypes
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple


# Matches dev localhost/127.0.0.1, local file:// / file:/// origins (never file://evil.com),
# and opaque "null" (further restricted on mutating verbs in is_origin_allowed).
ALLOWED_ORIGIN_RE = re.compile(
    r"^(null|file://(?:/.*)?|https?://(localhost|127\.0\.0\.1)(:\d+)?)$"
)
ALLOWED_HOST_RE = re.compile(
    r"^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$",
    re.IGNORECASE,
)

MUTATING_METHODS = frozenset({"POST", "DELETE", "PUT", "PATCH"})


class APIError(Exception):
    """Base HTTP error mapped cleanly by the router."""

    status_code: int = 500

    def __init__(self, message: str, status_code: Optional[int] = None):
        super().__init__(message)
        if status_code is not None:
            self.status_code = status_code


class BadRequestError(APIError):
    status_code = 400


class ForbiddenError(APIError):
    status_code = 403


class NotFoundError(APIError):
    status_code = 404


class ConflictError(APIError):
    status_code = 409


class PayloadTooLargeError(APIError):
    status_code = 413


class UnprocessableError(APIError):
    status_code = 422


class ServiceUnavailableError(APIError):
    status_code = 503


def is_host_allowed(host_header: Optional[str]) -> bool:
    """Blocks DNS-rebinding attacks by ensuring Host targets loopback only (SEC-02)."""
    if not host_header:
        return True
    return bool(ALLOWED_HOST_RE.match(host_header.strip()))


def is_origin_allowed(
    origin: Optional[str],
    method: str = "GET",
    user_agent: str = "",
    access_control_method: str = "",
) -> bool:
    """
    Validates Origin header against loopback & Electron file:/// origins (SEC-02).
    - Requests without Origin (native Python/urllib clients, same-origin probes) are allowed.
    - Foreign origins and file://host/... are rejected.
    - Opaque `Origin: null` is blocked on mutating POST/DELETE requests (and their CORS
      preflights) unless sent by the packaged Electron renderer (`Electron/` in User-Agent),
      preventing cross-site sandboxed iframe CSRF from regular web browsers.
    """
    if origin is None:
        return True
    if not ALLOWED_ORIGIN_RE.match(origin):
        return False
    if origin == "null":
        upper_method = (method or "GET").upper()
        req_method = (access_control_method or "").upper()
        is_mutating = upper_method in MUTATING_METHODS or (
            upper_method == "OPTIONS" and req_method in MUTATING_METHODS
        )
        if is_mutating and "Electron/" not in (user_agent or ""):
            return False
    return True


def send_cors_headers(handler, origin_ok: bool = True) -> None:
    origin = handler.headers.get("Origin")
    if origin_ok and origin and ALLOWED_ORIGIN_RE.match(origin):
        handler.send_header("Access-Control-Allow-Origin", origin)
    # Always emit Vary: Origin so cached thumbnails without Origin are never reused for CORS canvas reads
    handler.send_header("Vary", "Origin")
    handler.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
    handler.send_header("Access-Control-Allow-Headers", "Content-Type, Range")
    handler.send_header(
        "Access-Control-Expose-Headers",
        "Content-Range, Accept-Ranges, Content-Length, Content-Disposition",
    )


def send_json(handler, data: Any, status: int = 200, origin_ok: bool = True) -> None:
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    send_cors_headers(handler, origin_ok=origin_ok)
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def send_text(
    handler,
    text: str,
    content_type: str,
    status: int = 200,
    filename: Optional[str] = None,
    origin_ok: bool = True,
) -> None:
    body = text.encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    if filename:
        safe_fn = re.sub(r'[\r\n"\\]+', "_", filename)
        handler.send_header("Content-Disposition", f'attachment; filename="{safe_fn}"')
    send_cors_headers(handler, origin_ok=origin_ok)
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def send_file(handler, path: str, content_type: Optional[str] = None, cache: bool = False) -> None:
    try:
        size = os.path.getsize(path)
    except OSError:
        send_json(handler, {"error": "File not reachable (drive offline?)"}, status=404)
        return
    content_type = content_type or mimetypes.guess_type(path)[0] or "application/octet-stream"
    start, end = 0, max(0, size - 1)
    status = 200
    rng = handler.headers.get("Range")
    if rng:
        if size == 0:
            handler.send_response(416)
            handler.send_header("Content-Range", "bytes */0")
            handler.send_header("Content-Length", "0")
            send_cors_headers(handler)
            handler.end_headers()
            return
        m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                suffix = int(m.group(2))
                if suffix <= 0:
                    start = size
                else:
                    start = max(0, size - suffix)
            end = min(end, size - 1)
            if start > end or start >= size:
                handler.send_response(416)
                handler.send_header("Content-Range", f"bytes */{size}")
                handler.send_header("Content-Length", "0")
                send_cors_headers(handler)
                handler.end_headers()
                return
            status = 206
    length = 0 if size == 0 else (end - start + 1)
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Accept-Ranges", "bytes")
    handler.send_header("Content-Length", str(length))
    if status == 206:
        handler.send_header("Content-Range", f"bytes {start}-{end}/{size}")
    handler.send_header("Cache-Control", "max-age=86400" if cache else "no-cache")
    send_cors_headers(handler)
    handler.end_headers()
    if handler.command == "HEAD" or length == 0:
        return
    try:
        with open(path, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(1024 * 1024, remaining))
                if not chunk:
                    break
                handler.wfile.write(chunk)
                remaining -= len(chunk)
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
        pass


def read_json_body(handler, max_bytes: int = 32 * 1024 * 1024) -> Dict[str, Any]:
    """Strictly validates Content-Length and decodes a JSON object body (BUG-15)."""
    raw_len = handler.headers.get("Content-Length")
    if raw_len is None or str(raw_len).strip() == "":
        content_length = 0
    else:
        try:
            content_length = int(str(raw_len).strip())
        except ValueError:
            raise BadRequestError("Invalid Content-Length header")
        if content_length < 0:
            raise BadRequestError("Negative Content-Length header")
    if content_length > max_bytes:
        raise PayloadTooLargeError("Request body too large")
    body_bytes = handler.rfile.read(content_length) if content_length else b""
    if not body_bytes or not body_bytes.strip():
        return {}
    try:
        data = json.loads(body_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BadRequestError(f"Malformed JSON body: {exc}")
    if not isinstance(data, dict):
        raise BadRequestError("JSON request body must be an object")
    return data


def parse_int_param(
    qdict: Dict[str, str],
    key: str,
    default: int,
    min_val: Optional[int] = None,
    max_val: Optional[int] = None,
) -> int:
    raw = (qdict.get(key) or "").strip()
    if not raw:
        val = default
    else:
        try:
            val = int(raw)
        except ValueError:
            raise BadRequestError(f"Invalid integer parameter '{key}': {raw!r}")
    if min_val is not None:
        val = max(min_val, val)
    if max_val is not None:
        val = min(max_val, val)
    return val


def parse_optional_int_param(
    qdict: Dict[str, str],
    key: str,
    min_val: Optional[int] = None,
    max_val: Optional[int] = None,
) -> Optional[int]:
    raw = (qdict.get(key) or "").strip()
    if not raw:
        return None
    try:
        val = int(raw)
    except ValueError:
        raise BadRequestError(f"Invalid integer parameter '{key}': {raw!r}")
    if min_val is not None and val < min_val:
        raise BadRequestError(f"Parameter '{key}' must be >= {min_val}")
    if max_val is not None and val > max_val:
        raise BadRequestError(f"Parameter '{key}' must be <= {max_val}")
    return val


def parse_float_param(
    qdict: Dict[str, str],
    key: str,
    default: float,
    min_val: Optional[float] = None,
    max_val: Optional[float] = None,
) -> float:
    raw = (qdict.get(key) or "").strip()
    if not raw:
        val = default
    else:
        try:
            val = float(raw)
        except ValueError:
            raise BadRequestError(f"Invalid numeric parameter '{key}': {raw!r}")
        if not math.isfinite(val):
            raise BadRequestError(f"Non-finite numeric parameter '{key}'")
    if min_val is not None:
        val = max(min_val, val)
    if max_val is not None:
        val = min(max_val, val)
    return val


def parse_body_float(value: Any, key: str, default: float = 0.0) -> float:
    if value is None or value == "":
        return default
    try:
        val = float(value)
    except (TypeError, ValueError):
        raise BadRequestError(f"Invalid numeric field '{key}'")
    if not math.isfinite(val):
        raise BadRequestError(f"Non-finite numeric field '{key}'")
    return val


def parse_body_int(value: Any, key: str, default: int = 0) -> int:
    if value is None or value == "":
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        raise BadRequestError(f"Invalid integer field '{key}'")


def safe_localtime(ts: Any, utc: bool = False) -> Optional[datetime]:
    """Windows-safe timestamp conversion (handles pre-1970 or corrupt EXIF dates, BUG-12)."""
    if ts is None:
        return None
    try:
        ts_f = float(ts)
        if not math.isfinite(ts_f):
            return None
        if utc:
            return datetime.fromtimestamp(ts_f, tz=timezone.utc)
        return datetime.fromtimestamp(ts_f)
    except (OSError, OverflowError, ValueError, TypeError):
        return None


def safe_strftime(ts: Any, fmt: str, utc: bool = False) -> str:
    dt = safe_localtime(ts, utc=utc)
    if dt is None:
        return ""
    try:
        return dt.strftime(fmt)
    except (OSError, ValueError):
        return ""


def safe_year_bounds(year_int: int, month_int: int = 0) -> Optional[Tuple[float, float]]:
    """Computes local epoch [lo, hi) bounds safely without Windows time.mktime pre-1970 crashes."""
    try:
        if 1 <= month_int <= 12:
            start_dt = datetime(year_int, month_int, 1)
            ny, nm = (year_int + 1, 1) if month_int == 12 else (year_int, month_int + 1)
            end_dt = datetime(ny, nm, 1)
        else:
            start_dt = datetime(year_int, 1, 1)
            end_dt = datetime(year_int + 1, 1, 1)
        return start_dt.timestamp(), end_dt.timestamp()
    except (OSError, OverflowError, ValueError):
        return None


def xml_escape(s: Any) -> str:
    return (
        str(s or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&apos;")
    )
