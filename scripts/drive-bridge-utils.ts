import fs from "node:fs";
import path from "node:path";

export const DEFAULT_HOST_BRIDGE_PORT = 38481;
export const DEFAULT_HOST_BRIDGE_TOKEN = "media-gallery-local-bridge";

export const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".bmp",
  ".svg",
  ".tiff",
  ".heic",
  ".avif",
]);

export const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".webm",
  ".mkv",
  ".avi",
  ".mov",
  ".flv",
  ".wmv",
  ".m4v",
]);

export const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".ogg",
  ".flac",
  ".aac",
  ".m4a",
  ".wma",
]);

export const MEDIA_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
]);

export const IGNORED_WALK_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".prisma",
  "prisma",
  "build",
  "dist",
  ".expo",
  "android",
  "ios",
  "venv",
  "__pycache__",
  ".gemini",
  "caddy_data",
  "db_data",
  "redis_data",
  ".idea",
  ".vscode",
  "mobile",
  "$recycle.bin",
  "system volume information",
]);

export const DISCONNECT_ERRNO_CODES = new Set([
  "ENODEV",
  "ENXIO",
  "EIO",
  "ESTALE",
  "ETIMEDOUT",
  "EBUSY",
  "ENOTREADY",
  "UNKNOWN",
]);

export type ParsedBridgePathResult =
  | {
      ok: true;
      driveLetter: string;
      driveRoot: string;
      resolvedPath: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Parse and validate a Windows drive path or Linux container drive mount path (/host_drives/<letter>, /mnt/<letter>).
 */
export function parseBridgeTargetPath(rawPath: string): ParsedBridgePathResult {
  if (!rawPath || typeof rawPath !== "string") {
    return { ok: false, error: "Path is required" };
  }
  if (rawPath.includes("\0")) {
    return { ok: false, error: "Invalid null byte in path" };
  }

  let candidate = rawPath.trim();
  const unixForm = candidate.replace(/\\/g, "/");

  if (unixForm.startsWith("//")) {
    return { ok: false, error: "UNC network paths are not allowed" };
  }

  // Translate container mount formats back into native Windows drive paths
  const containerPrefixes = [
    /^\/host_drives\/([a-zA-Z])(?:\/(.*))?$/,
    /^\/run\/desktop\/mnt\/host\/([a-zA-Z])(?:\/(.*))?$/,
    /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/,
  ];
  for (const re of containerPrefixes) {
    const match = re.exec(unixForm);
    if (match) {
      const letter = match[1].toUpperCase();
      const sub = (match[2] || "").replace(/^\/+/, "").replace(/\//g, "\\");
      candidate = sub ? `${letter}:\\${sub}` : `${letter}:\\`;
      break;
    }
  }

  const winMatch = /^([a-zA-Z]):(?:[/\\](.*))?$/.exec(candidate.replace(/\//g, "\\"));
  if (!winMatch) {
    return { ok: false, error: `Unsupported host path format: ${rawPath}` };
  }

  const driveLetter = winMatch[1].toUpperCase();
  const driveRoot = `${driveLetter}:\\`;
  const rawSubpath = winMatch[2] || "";
  const segments = rawSubpath.split(/[\\/]+/).filter(Boolean);

  for (const segment of segments) {
    if (segment === "..") {
      return { ok: false, error: "Path traversal segments are not allowed" };
    }
  }

  const cleanSubpath = segments.filter((s) => s !== ".").join("\\");
  const resolvedPath = cleanSubpath
    ? path.win32.resolve(driveRoot, cleanSubpath)
    : driveRoot;

  if (!resolvedPath.toUpperCase().startsWith(driveRoot)) {
    return { ok: false, error: "Resolved path escapes drive root" };
  }

  return {
    ok: true,
    driveLetter,
    driveRoot,
    resolvedPath,
  };
}

/**
 * Classify a media extension into image, video, audio, or other.
 */
export function classifyMediaExtension(ext: string): "image" | "video" | "audio" | "other" {
  const lower = ext.toLowerCase();
  if (IMAGE_EXTENSIONS.has(lower)) return "image";
  if (VIDEO_EXTENSIONS.has(lower)) return "video";
  if (AUDIO_EXTENSIONS.has(lower)) return "audio";
  return "other";
}

/**
 * Return true if an error object represents an offline, disconnected, or reset external drive.
 */
export function isDisconnectError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && DISCONNECT_ERRNO_CODES.has(code)) {
    return true;
  }
  const errno = (err as { errno?: unknown }).errno;
  // Windows ERROR_NOT_READY (21), ERROR_BAD_UNIT (20), ERROR_DEV_NOT_EXIST (55), ERROR_NO_SUCH_DEVICE
  if (typeof errno === "number" && (errno === -4045 || errno === -4082 || errno === 21 || errno === 55)) {
    return true;
  }
  return false;
}

/**
 * Return true if a directory name should be skipped during recursive media scanning.
 */
export function shouldSkipWalkDirectory(name: string): boolean {
  if (!name || name.startsWith(".")) return true;
  return IGNORED_WALK_DIRS.has(name.toLowerCase());
}

/**
 * Load simple KEY=VALUE entries from a .env file into process.env if not already defined.
 */
export function loadEnvFileDefaults(envFilePath: string): void {
  if (!fs.existsSync(envFilePath)) return;
  try {
    const content = fs.readFileSync(envFilePath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env
  }
}
