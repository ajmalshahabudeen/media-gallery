#!/usr/bin/env python3
import os
import sys
import json
import re
import socket
import mimetypes
import gc
from datetime import datetime
from concurrent.futures import ProcessPoolExecutor, as_completed

from host_bridge_client import (
    DISCONNECT_ERRNOS,
    bridge_walk,
    is_windows_or_drive_path,
    should_use_bridge,
)

IMAGE_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.tiff', '.heic', '.avif'}
VIDEO_EXTENSIONS = {'.mp4', '.webm', '.mkv', '.avi', '.mov', '.flv', '.wmv', '.m4v'}
AUDIO_EXTENSIONS = {'.mp3', '.wav', '.ogg', '.flac', '.aac', '.m4a', '.wma'}
MEDIA_EXTENSIONS = IMAGE_EXTENSIONS | VIDEO_EXTENSIONS | AUDIO_EXTENSIONS


class RedisClient:
    """Lightweight Python Redis client using standard TCP socket (RESP protocol)."""

    def __init__(self, host='127.0.0.1', port=6379, timeout=2.0):
        redis_url = os.environ.get('REDIS_URL', '')
        if 'redis://' in redis_url:
            try:
                parts = redis_url.replace('redis://', '').split('/')[0].split(':')
                if parts[0]:
                    host = parts[0]
                if len(parts) > 1 and parts[1].isdigit():
                    port = int(parts[1])
            except Exception:
                pass
        self.host = os.environ.get('REDIS_HOST', host)
        self.port = int(os.environ.get('REDIS_PORT', port))
        self.timeout = timeout

    def _connect(self):
        hosts_to_try = [self.host]
        for candidate in ['redis', '127.0.0.1', 'localhost', 'host.docker.internal']:
            if candidate not in hosts_to_try:
                hosts_to_try.append(candidate)

        for h in hosts_to_try:
            try:
                sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                sock.settimeout(self.timeout)
                sock.connect((h, self.port))
                return sock
            except Exception:
                continue
        return None

    def set(self, key, value, ex=3600):
        """SET key value EX ex"""
        sock = self._connect()
        if not sock:
            return False
        try:
            val_bytes = value.encode('utf-8') if isinstance(value, str) else value
            cmd = (
                f"*4\r\n$3\r\nSET\r\n${len(key)}\r\n{key}\r\n${len(val_bytes)}\r\n".encode('utf-8')
                + val_bytes
                + f"\r\n$2\r\nEX\r\n${len(str(ex))}\r\n{ex}\r\n".encode('utf-8')
            )
            sock.sendall(cmd)
            resp = sock.recv(1024)
            sock.close()
            return b"+OK" in resp
        except Exception:
            return False

    def lpush(self, key, value):
        """LPUSH key value"""
        sock = self._connect()
        if not sock:
            return False
        try:
            val_bytes = value.encode('utf-8') if isinstance(value, str) else value
            cmd = f"*3\r\n$5\r\nLPUSH\r\n${len(key)}\r\n{key}\r\n${len(val_bytes)}\r\n".encode('utf-8') + val_bytes + b"\r\n"
            sock.sendall(cmd)
            sock.recv(1024)
            sock.close()
            return True
        except Exception:
            return False


def get_media_type(ext):
    ext = ext.lower()
    if ext in IMAGE_EXTENSIONS:
        return 'image'
    elif ext in VIDEO_EXTENSIONS:
        return 'video'
    elif ext in AUDIO_EXTENSIONS:
        return 'audio'
    return 'other'


IGNORED_DIRS = {
    'node_modules', '.git', '.next', '.prisma', 'prisma', 'build', 'dist',
    '.expo', 'android', 'ios', 'venv', '__pycache__', '.gemini', 'caddy_data',
    'db_data', 'redis_data', '.idea', '.vscode', 'mobile'
}


def resolve_target_path(target_path):
    if not target_path:
        return target_path

    norm_path = target_path.replace('\\', '/').strip()
    if os.path.exists(norm_path):
        return norm_path

    drive_match = re.match(r'^([a-zA-Z]):[/\\]?(.*)', norm_path)
    if drive_match:
        dl_lower = drive_match.group(1).lower()
        dl_upper = drive_match.group(1).upper()
        subpath = drive_match.group(2).strip('/')

        candidates = []
        for dl in (dl_lower, dl_upper):
            bases = [
                f"/host_drives/{dl}",
                f"/run/desktop/mnt/host/{dl}",
                f"/mnt/{dl}",
                f"/host_media/{dl}",
            ]
            for base in bases:
                candidates.append(os.path.join(base, subpath) if subpath else base)

        if subpath:
            candidates.append(os.path.join("/host_media", subpath))

        for candidate in candidates:
            if candidate and os.path.exists(candidate):
                sys.stderr.write(f"[Python Bridge] Dynamically resolved '{target_path}' -> '{candidate}'\n")
                sys.stderr.flush()
                return candidate

    return norm_path


def emit_progress(scanned_files, scanned_folders, current_folder, latest_file, redis_client=None):
    progress_data = {
        "scannedFiles": scanned_files,
        "scannedFolders": scanned_folders,
        "currentFolder": current_folder,
        "latestFile": latest_file
    }
    progress_json = json.dumps(progress_data)
    sys.stderr.write(f"PROGRESS:{progress_json}\n")
    sys.stderr.flush()

    if redis_client:
        redis_client.set("media_indexing_progress", progress_json, ex=60)
        redis_client.lpush("media_scan_queue", progress_json)


def enqueue_preview_tasks(media_tasks, redis_client):
    if not media_tasks or not redis_client:
        return
    redis_client.set("preview_total_count", len(media_tasks))
    redis_client.set("preview_completed_count", 0)
    for f in media_tasks:
        redis_client.lpush("media_preview_tasks", json.dumps({"path": f["path"], "type": f["type"]}))


def scan_via_host_bridge(raw_target_path, redis_client):
    reachable, status, data = bridge_walk(raw_target_path, timeout=180.0)
    if not reachable:
        return None

    data = data or {}
    if status == 503 or data.get("offline") or data.get("unmounted") or data.get("error"):
        err_msg = data.get("error") or f"External volume or path not found on Windows host: {raw_target_path}"
        is_offline = bool(data.get("offline")) or status == 503
        sys.stderr.write(f"[Python Scanner] Bridge reported unmounted/offline ({status}): {err_msg}\n")
        sys.stderr.flush()
        emit_progress(0, 0, f"Offline: {raw_target_path}", "", redis_client)
        return {
            "error": err_msg,
            "unmounted": True,
            "offline": is_offline,
            "targetPath": raw_target_path,
            "resolvedPath": data.get("resolvedPath", raw_target_path),
            "totalFiles": 0,
            "folders": [],
            "files": [],
        }

    all_files = data.get("files") or []
    all_folders = data.get("folders") or []
    latest_name = all_files[-1]["name"] if all_files else ""
    emit_progress(len(all_files), len(all_folders), "Completed", latest_name, redis_client)

    media_tasks = [f for f in all_files if f.get("type") in ("image", "video")]
    enqueue_preview_tasks(media_tasks, redis_client)

    sys.stderr.write(
        f"[Python Scanner] Host Bridge scan for '{raw_target_path}': Found {len(all_files)} media files.\n"
    )
    sys.stderr.flush()

    scan_result = {
        "targetPath": raw_target_path,
        "resolvedPath": data.get("resolvedPath", raw_target_path),
        "totalFiles": len(all_files),
        "folders": sorted(list(all_folders)),
        "files": all_files,
    }
    redis_client.set("media_scan_result", json.dumps(scan_result), ex=3600)
    return scan_result


def scan_single_subfolder(args):
    """Worker function for ProcessPoolExecutor multiprocessing."""
    sub_root, target_path = args
    files_batch = []
    folders_batch = set()
    fatal_errno = None

    rel_folder = os.path.relpath(sub_root, target_path)
    if rel_folder != ".":
        folders_batch.add(rel_folder)

    current_rel = rel_folder if rel_folder != "." else "/"

    try:
        with os.scandir(sub_root) as entries:
            for entry in entries:
                if entry.is_file(follow_symlinks=False):
                    ext = os.path.splitext(entry.name)[1].lower()
                    if ext in MEDIA_EXTENSIONS:
                        try:
                            stat = entry.stat()
                            mime, _ = mimetypes.guess_type(entry.path)
                            files_batch.append({
                                "id": f"{entry.path}_{stat.st_mtime}",
                                "name": entry.name,
                                "path": entry.path,
                                "folder": current_rel,
                                "size": stat.st_size,
                                "extension": ext,
                                "type": get_media_type(ext),
                                "mimeType": mime or f"{get_media_type(ext)}/*",
                                "modifiedAt": datetime.fromtimestamp(stat.st_mtime).isoformat()
                            })
                        except OSError as st_err:
                            if st_err.errno in DISCONNECT_ERRNOS:
                                fatal_errno = st_err.errno
                                break
                            continue
    except OSError as dir_err:
        if dir_err.errno in DISCONNECT_ERRNOS:
            fatal_errno = dir_err.errno
    except Exception:
        pass

    return files_batch, list(folders_batch), current_rel, fatal_errno


def scan_directory_multiprocess(raw_target_path):
    redis_client = RedisClient()
    sys.stderr.write(f"[Python Scanner] Starting media scan for: '{raw_target_path}'\n")
    sys.stderr.flush()

    if should_use_bridge(raw_target_path):
        bridge_result = scan_via_host_bridge(raw_target_path, redis_client)
        if bridge_result is not None:
            return bridge_result
        sys.stderr.write("[Python Scanner] Host Drive Bridge unreachable, checking local mounts...\n")
        sys.stderr.flush()

    target_path = resolve_target_path(raw_target_path)
    if not os.path.exists(target_path):
        hint = (
            " (Windows Host Drive Bridge unreachable — run scripts/start-drive-bridge.bat or run.bat)"
            if is_windows_or_drive_path(raw_target_path)
            else ""
        )
        err_msg = f"External volume or path not found on server: {raw_target_path}{hint}"
        sys.stderr.write(f"[Python Scanner] ERROR: {err_msg} (Resolved: '{target_path}')\n")
        sys.stderr.flush()
        emit_progress(0, 0, f"Path not found: {raw_target_path}", "", redis_client)
        return {
            "error": err_msg,
            "unmounted": True,
            "offline": True,
            "targetPath": raw_target_path,
            "resolvedPath": target_path,
            "totalFiles": 0,
            "folders": [],
            "files": []
        }

    # Verify target directory can actually be read (catches stale ENODEV 9p mounts early)
    try:
        with os.scandir(target_path) as it:
            next(it, None)
    except OSError as root_err:
        err_msg = f"External volume disconnected or unreadable for {raw_target_path}: {root_err.strerror or root_err}"
        sys.stderr.write(f"[Python Scanner] ERROR: {err_msg} (errno={root_err.errno})\n")
        sys.stderr.flush()
        emit_progress(0, 0, f"Offline: {raw_target_path}", "", redis_client)
        return {
            "error": err_msg,
            "unmounted": True,
            "offline": True,
            "targetPath": raw_target_path,
            "resolvedPath": target_path,
            "totalFiles": 0,
            "folders": [],
            "files": [],
        }

    sys.stderr.write(f"[Python Scanner] Resolved target path to: '{target_path}'\n")
    sys.stderr.flush()

    walk_errors = []
    subfolders_to_scan = [target_path]
    for root, dirs, _ in os.walk(target_path, onerror=lambda e: walk_errors.append(e)):
        dirs[:] = [d for d in dirs if d not in IGNORED_DIRS and not d.startswith('.')]
        for d in dirs:
            subfolders_to_scan.append(os.path.join(root, d))

    fatal_disconnect = any(getattr(e, "errno", None) in DISCONNECT_ERRNOS for e in walk_errors)

    all_files = []
    all_folders_set = set()
    last_emit_count = 0
    max_workers = min(os.cpu_count() or 2, 2)
    media_tasks = []

    with ProcessPoolExecutor(max_workers=max_workers) as executor:
        futures = [
            executor.submit(scan_single_subfolder, (sub_dir, target_path))
            for sub_dir in subfolders_to_scan
        ]

        for future in as_completed(futures):
            try:
                files_batch, folders_batch, current_rel, fatal_errno = future.result()
                if fatal_errno in DISCONNECT_ERRNOS:
                    fatal_disconnect = True
                all_files.extend(files_batch)
                all_folders_set.update(folders_batch)

                for f in files_batch:
                    if f["type"] in ("image", "video"):
                        media_tasks.append(f)

                if len(all_files) - last_emit_count >= 50 or len(all_files) == last_emit_count:
                    emit_progress(
                        len(all_files),
                        len(all_folders_set),
                        current_rel,
                        files_batch[-1]["name"] if files_batch else "",
                        redis_client,
                    )
                    last_emit_count = len(all_files)
            except Exception:
                pass

    # If the drive dropped mid-scan, never wipe out cached media as "Found 0 media files"
    if fatal_disconnect or not os.path.exists(target_path):
        err_msg = f"External volume disconnected during scan: {raw_target_path}"
        sys.stderr.write(f"[Python Scanner] ERROR: {err_msg}\n")
        sys.stderr.flush()
        emit_progress(0, 0, f"Offline: {raw_target_path}", "", redis_client)
        return {
            "error": err_msg,
            "unmounted": True,
            "offline": True,
            "targetPath": raw_target_path,
            "resolvedPath": target_path,
            "totalFiles": 0,
            "folders": [],
            "files": [],
        }

    emit_progress(len(all_files), len(all_folders_set), "Completed", "", redis_client)
    gc.collect()

    enqueue_preview_tasks(media_tasks, redis_client)

    sys.stderr.write(f"[Python Scanner] Completed scan for '{raw_target_path}': Found {len(all_files)} media files.\n")
    sys.stderr.flush()

    scan_result = {
        "targetPath": raw_target_path,
        "resolvedPath": target_path,
        "totalFiles": len(all_files),
        "folders": sorted(list(all_folders_set)),
        "files": all_files
    }

    redis_client.set("media_scan_result", json.dumps(scan_result), ex=3600)
    return scan_result


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No directory path provided."}))
        sys.exit(1)

    folder_arg = sys.argv[1]
    result = scan_directory_multiprocess(folder_arg)
    print(json.dumps(result))
