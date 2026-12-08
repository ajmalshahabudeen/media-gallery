#!/usr/bin/env python3
"""Shared HTTP client for talking to the Windows Host Drive Bridge from Python workers."""

import errno
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_BRIDGE_PORT = 38481
DEFAULT_BRIDGE_TOKEN = "media-gallery-local-bridge"

DISCONNECT_ERRNOS = {
    code
    for code in (
        getattr(errno, "ENODEV", None),
        getattr(errno, "ENXIO", None),
        getattr(errno, "EIO", None),
        getattr(errno, "ESTALE", None),
        getattr(errno, "ETIMEDOUT", None),
        getattr(errno, "EBUSY", None),
    )
    if code is not None
}

_CACHED_BASE_URL = None
_CACHED_BASE_URL_EXPIRES = 0.0
_DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def is_bridge_disabled():
    raw = os.environ.get("HOST_BRIDGE_URL", "").strip().lower()
    return raw in ("off", "disabled", "false", "0")


def is_windows_or_drive_path(raw_path):
    if not raw_path:
        return False
    norm = raw_path.replace("\\", "/").strip()
    return bool(
        re.match(r"^[a-zA-Z]:([/\\]|$)", norm)
        or re.match(r"^/host_drives/[a-zA-Z](/|$)", norm)
        or re.match(r"^/run/desktop/mnt/host/[a-zA-Z](/|$)", norm)
        or re.match(r"^/mnt/[a-zA-Z](/|$)", norm)
    )


def should_use_bridge(raw_path):
    if is_bridge_disabled():
        return False
    if os.name == "nt" and not os.environ.get("HOST_BRIDGE_URL"):
        return False
    return is_windows_or_drive_path(raw_path)


def get_bridge_token():
    return os.environ.get("HOST_BRIDGE_TOKEN", DEFAULT_BRIDGE_TOKEN) or DEFAULT_BRIDGE_TOKEN


def get_candidate_base_urls():
    global _CACHED_BASE_URL, _CACHED_BASE_URL_EXPIRES
    if is_bridge_disabled():
        return []

    urls = []
    if _CACHED_BASE_URL and time.time() < _CACHED_BASE_URL_EXPIRES:
        urls.append(_CACHED_BASE_URL)

    env_url = os.environ.get("HOST_BRIDGE_URL", "").strip().rstrip("/")
    port = int(os.environ.get("HOST_BRIDGE_PORT", DEFAULT_BRIDGE_PORT))
    if env_url:
        urls.append(env_url)
        if "host.docker.internal" in env_url:
            urls.append(env_url.replace("host.docker.internal", "host.kiri.internal"))
    else:
        urls.append(f"http://host.docker.internal:{port}")
        urls.append(f"http://host.kiri.internal:{port}")
        if os.name == "nt":
            urls.append(f"http://127.0.0.1:{port}")

    deduped = []
    for u in urls:
        if u and u not in deduped:
            deduped.append(u)
    return deduped


def _open_bridge(path_and_query, timeout=5.0, retries=2):
    global _CACHED_BASE_URL, _CACHED_BASE_URL_EXPIRES
    candidates = get_candidate_base_urls()
    if not candidates:
        return False, 0, b""

    headers = {"X-Bridge-Token": get_bridge_token(), "Connection": "close"}
    last_err = None
    max_rounds = max(1, 1 + retries)

    for attempt in range(max_rounds):
        round_started = time.monotonic()
        for base in candidates:
            req = urllib.request.Request(f"{base}{path_and_query}", headers=headers, method="GET")
            try:
                with _DIRECT_OPENER.open(req, timeout=timeout) as resp:
                    _CACHED_BASE_URL = base
                    _CACHED_BASE_URL_EXPIRES = time.time() + 30.0
                    return True, resp.status, resp.read()
            except urllib.error.HTTPError as http_err:
                _CACHED_BASE_URL = base
                _CACHED_BASE_URL_EXPIRES = time.time() + 30.0
                body = http_err.read() if hasattr(http_err, "read") else b""
                return True, http_err.code, body
            except Exception as err:
                last_err = err
                if _CACHED_BASE_URL == base:
                    _CACHED_BASE_URL = None
                continue

        # Retry quickly only on fast connection/relay resets (not after a full walk timeout)
        elapsed = time.monotonic() - round_started
        if attempt + 1 < max_rounds and elapsed < min(10.0, max(1.0, timeout * 0.6)):
            time.sleep(0.25 * (attempt + 1))
        else:
            break

    if last_err is not None:
        sys.stderr.write(f"[HostBridgeClient] Bridge unreachable for {path_and_query}: {last_err}\n")
        sys.stderr.flush()
    return False, 0, b""


def bridge_json(path_and_query, timeout=10.0):
    reachable, status, body = _open_bridge(path_and_query, timeout=timeout)
    if not reachable:
        return False, 0, None
    try:
        return True, status, json.loads(body.decode("utf-8")) if body else {}
    except Exception:
        return True, status, None


def bridge_bytes(path_and_query, timeout=15.0):
    reachable, status, body = _open_bridge(path_and_query, timeout=timeout)
    if not reachable or status != 200:
        return reachable, status, None
    return True, status, body


def bridge_stat(target_path, timeout=3.0):
    q = urllib.parse.quote(target_path, safe="")
    reachable, status, data = bridge_json(f"/stat?path={q}", timeout=timeout)
    if not reachable:
        return {"reachable": False, "exists": False, "offline": False}
    data = data or {}
    return {
        "reachable": True,
        "exists": bool(data.get("exists")),
        "offline": bool(data.get("offline")) or status == 503,
        "isFile": bool(data.get("isFile")),
        "isDirectory": bool(data.get("isDirectory")),
        "size": data.get("size", 0),
        "resolvedPath": data.get("resolvedPath", target_path),
        "error": data.get("error"),
    }


def bridge_walk(target_path, timeout=120.0):
    q = urllib.parse.quote(target_path, safe="")
    return bridge_json(f"/walk?path={q}", timeout=timeout)


def bridge_file_url_and_header(target_path):
    candidates = get_candidate_base_urls()
    if not candidates:
        return None, None
    q = urllib.parse.quote(target_path, safe="")
    url = f"{candidates[0]}/file?path={q}"
    header_line = f"X-Bridge-Token: {get_bridge_token()}\r\n"
    return url, header_line
