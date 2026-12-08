#!/usr/bin/env bun
/**
 * Windows Host Drive Bridge for Kiri / Docker containers.
 *
 * Exposes read/write/walk/stream operations for Windows drives strictly on
 * 127.0.0.1 (reached inside Kiri containers via http://host.docker.internal:<port>),
 * avoiding WSL2 9p/drvfs stale mounts and Kiri rprivate bind-mount failures when
 * external USB drives disconnect and reconnect.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { resolveByteRange } from "../lib/byte-range";
import { getMediaMimeType } from "../lib/media-mime";
import { findUniqueFilePath } from "../lib/media-upload-paths";
import {
  classifyMediaExtension,
  DEFAULT_HOST_BRIDGE_PORT,
  DEFAULT_HOST_BRIDGE_TOKEN,
  isDisconnectError,
  loadEnvFileDefaults,
  MEDIA_EXTENSIONS,
  parseBridgeTargetPath,
  shouldSkipWalkDirectory,
} from "./drive-bridge-utils";

loadEnvFileDefaults(path.resolve(process.cwd(), ".env"));

const BRIDGE_HOST = "127.0.0.1";
const BRIDGE_PORT = Number(process.env.HOST_BRIDGE_PORT || DEFAULT_HOST_BRIDGE_PORT);
const BRIDGE_TOKEN = process.env.HOST_BRIDGE_TOKEN || DEFAULT_HOST_BRIDGE_TOKEN;
const DRIVE_ROOT_PROBE_TIMEOUT_MS = 1800;
const DRIVE_STAT_TIMEOUT_MS = 3500;
const IS_SUPERVISED = process.env.HOST_BRIDGE_SUPERVISED === "1";

interface WalkFileItem {
  id: string;
  name: string;
  path: string;
  folder: string;
  size: number;
  extension: string;
  type: "image" | "video" | "audio" | "other";
  mimeType: string;
  modifiedAt: string;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent || res.destroyed || res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function isAuthorizedRequest(req: http.IncomingMessage): boolean {
  const headerToken = req.headers["x-bridge-token"];
  if (typeof headerToken === "string" && headerToken === BRIDGE_TOKEN) {
    return true;
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim() === BRIDGE_TOKEN;
  }
  return false;
}

async function statWithTimeout(targetPath: string, timeoutMs = DRIVE_STAT_TIMEOUT_MS): Promise<fs.Stats> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fs.promises.stat(targetPath),
      new Promise<never>((_, reject) => {
        const err = new Error(`Timed out accessing ${targetPath}`) as NodeJS.ErrnoException;
        err.code = "ETIMEDOUT";
        timer = setTimeout(() => reject(err), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function isDriveRootOnline(driveRoot: string, timeoutMs = DRIVE_STAT_TIMEOUT_MS): Promise<boolean> {
  try {
    await statWithTimeout(driveRoot, timeoutMs);
    return true;
  } catch {
    return false;
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

async function handleDrives(res: http.ServerResponse): Promise<void> {
  const letters = "CDEFGHIJKLMNOPQRSTUVWXYZAB".split("");
  const checks = await Promise.all(
    letters.map(async (letter) => {
      const basePath = `${letter}:\\`;
      const online = await isDriveRootOnline(basePath, DRIVE_ROOT_PROBE_TIMEOUT_MS);
      if (!online) return null;
      return {
        id: letter.toLowerCase(),
        letter,
        label: `Windows Drive ${letter}:\\`,
        basePath,
      };
    })
  );
  sendJson(res, 200, { drives: checks.filter(Boolean) });
}

async function handleStat(url: URL, res: http.ServerResponse): Promise<void> {
  const rawPath = url.searchParams.get("path") || "";
  const parsed = parseBridgeTargetPath(rawPath);
  if (!parsed.ok) {
    sendJson(res, 400, { error: parsed.error, exists: false, offline: false });
    return;
  }

  const driveOnline = await isDriveRootOnline(parsed.driveRoot);
  if (!driveOnline) {
    sendJson(res, 503, {
      error: `Drive ${parsed.driveRoot} is disconnected or offline`,
      exists: false,
      offline: true,
      driveRoot: parsed.driveRoot,
      resolvedPath: parsed.resolvedPath,
    });
    return;
  }

  try {
    const st = await statWithTimeout(parsed.resolvedPath);
    sendJson(res, 200, {
      exists: true,
      offline: false,
      isDirectory: st.isDirectory(),
      isFile: st.isFile(),
      size: st.size,
      mtimeMs: st.mtimeMs,
      resolvedPath: parsed.resolvedPath,
    });
  } catch (err) {
    const stillOnline = !isDisconnectError(err) && (await isDriveRootOnline(parsed.driveRoot));
    if (!stillOnline) {
      sendJson(res, 503, {
        error: `Drive ${parsed.driveRoot} disconnected while checking ${parsed.resolvedPath}`,
        exists: false,
        offline: true,
        resolvedPath: parsed.resolvedPath,
      });
      return;
    }
    sendJson(res, 200, {
      exists: false,
      offline: false,
      isDirectory: false,
      isFile: false,
      resolvedPath: parsed.resolvedPath,
    });
  }
}

async function handleList(url: URL, res: http.ServerResponse): Promise<void> {
  const rawPath = url.searchParams.get("path") || "";
  const parsed = parseBridgeTargetPath(rawPath);
  if (!parsed.ok) {
    sendJson(res, 400, { error: parsed.error, folders: [] });
    return;
  }

  if (!(await isDriveRootOnline(parsed.driveRoot))) {
    sendJson(res, 503, { error: `Drive ${parsed.driveRoot} is offline`, offline: true, folders: [] });
    return;
  }

  try {
    const entries = await fs.promises.readdir(parsed.resolvedPath, { withFileTypes: true });
    const folders = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => ({ name: entry.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    sendJson(res, 200, { folders, offline: false });
  } catch (err) {
    const offline = isDisconnectError(err) || !(await isDriveRootOnline(parsed.driveRoot));
    sendJson(res, offline ? 503 : 404, {
      error: offline
        ? `Drive ${parsed.driveRoot} disconnected`
        : `Folder not found: ${parsed.resolvedPath}`,
      offline,
      folders: [],
    });
  }
}

async function handleWalk(url: URL, res: http.ServerResponse): Promise<void> {
  const rawPath = url.searchParams.get("path") || "";
  const parsed = parseBridgeTargetPath(rawPath);
  if (!parsed.ok) {
    sendJson(res, 400, { error: parsed.error, unmounted: true, offline: false, files: [], folders: [] });
    return;
  }
  const { driveRoot, resolvedPath } = parsed;

  if (!(await isDriveRootOnline(driveRoot))) {
    sendJson(res, 503, {
      error: `External volume ${driveRoot} is currently disconnected`,
      unmounted: true,
      offline: true,
      targetPath: rawPath,
      resolvedPath,
      totalFiles: 0,
      folders: [],
      files: [],
    });
    return;
  }

  try {
    const rootStat = await statWithTimeout(resolvedPath);
    if (!rootStat.isDirectory()) {
      sendJson(res, 400, {
        error: `Target path is not a directory: ${rawPath}`,
        unmounted: true,
        offline: false,
        totalFiles: 0,
        folders: [],
        files: [],
      });
      return;
    }
  } catch (err) {
    const offline = isDisconnectError(err) || !(await isDriveRootOnline(driveRoot));
    sendJson(res, offline ? 503 : 404, {
      error: offline
        ? `External volume ${driveRoot} disconnected`
        : `External volume or path not found on host: ${rawPath}`,
      unmounted: true,
      offline,
      targetPath: rawPath,
      resolvedPath,
      totalFiles: 0,
      folders: [],
      files: [],
    });
    return;
  }

  const files: WalkFileItem[] = [];
  const foldersSet = new Set<string>();
  const queue: string[] = [resolvedPath];
  let disconnectDetected = false;

  // Sequential directory walk keeps USB-SATA bridges responsive without brownouts
  async function worker() {
    while (queue.length > 0 && !disconnectDetected) {
      const currentDir = queue.shift();
      if (!currentDir) continue;

      const relFolderRaw = path.win32.relative(resolvedPath, currentDir);
      const relFolder = relFolderRaw ? relFolderRaw.replace(/\\/g, "/") : ".";
      const currentRel = relFolder === "." ? "/" : relFolder;
      if (relFolder !== ".") {
        foldersSet.add(relFolder);
      }

      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
      } catch (err) {
        if (isDisconnectError(err) || !(await isDriveRootOnline(driveRoot))) {
          disconnectDetected = true;
          return;
        }
        continue;
      }

      for (const entry of entries) {
        if (disconnectDetected) return;
        const fullEntryPath = path.win32.join(currentDir, entry.name);
        if (entry.isDirectory()) {
          if (!shouldSkipWalkDirectory(entry.name)) {
            queue.push(fullEntryPath);
          }
          continue;
        }
        if (!entry.isFile()) continue;

        const ext = path.win32.extname(entry.name).toLowerCase();
        if (!MEDIA_EXTENSIONS.has(ext)) continue;

        try {
          const st = await statWithTimeout(fullEntryPath, DRIVE_STAT_TIMEOUT_MS);
          const mediaType = classifyMediaExtension(ext);
          const mime = getMediaMimeType(entry.name);
          const mtimeSec = st.mtimeMs / 1000;
          files.push({
            id: `${fullEntryPath}_${mtimeSec}`,
            name: entry.name,
            path: fullEntryPath,
            folder: currentRel,
            size: st.size,
            extension: ext,
            type: mediaType,
            mimeType: mime === "application/octet-stream" ? `${mediaType}/*` : mime,
            modifiedAt: new Date(st.mtimeMs).toISOString(),
          });
        } catch (err) {
          if (isDisconnectError(err) || !(await isDriveRootOnline(driveRoot))) {
            disconnectDetected = true;
            return;
          }
        }
      }
    }
  }

  await worker();

  if (!disconnectDetected && files.length === 0 && !(await isDriveRootOnline(driveRoot))) {
    disconnectDetected = true;
  }

  if (disconnectDetected) {
    sendJson(res, 503, {
      error: `External volume ${driveRoot} disconnected during scan`,
      unmounted: true,
      offline: true,
      targetPath: rawPath,
      resolvedPath,
      totalFiles: 0,
      folders: [],
      files: [],
    });
    return;
  }

  sendJson(res, 200, {
    targetPath: rawPath,
    resolvedPath,
    totalFiles: files.length,
    folders: Array.from(foldersSet).sort(),
    files,
    offline: false,
  });
}

async function handleFile(req: http.IncomingMessage, url: URL, res: http.ServerResponse): Promise<void> {
  const rawPath = url.searchParams.get("path") || "";
  const parsed = parseBridgeTargetPath(rawPath);
  if (!parsed.ok) {
    sendJson(res, 400, { error: parsed.error });
    return;
  }

  if (!(await isDriveRootOnline(parsed.driveRoot))) {
    res.setHeader("Retry-After", "3");
    sendJson(res, 503, { error: `External drive ${parsed.driveRoot} is temporarily disconnected`, offline: true });
    return;
  }

  let st: fs.Stats;
  try {
    st = await statWithTimeout(parsed.resolvedPath);
  } catch (err) {
    const offline = isDisconnectError(err) || !(await isDriveRootOnline(parsed.driveRoot));
    if (offline) {
      res.setHeader("Retry-After", "3");
      sendJson(res, 503, { error: `External drive ${parsed.driveRoot} is temporarily disconnected`, offline: true });
    } else {
      sendJson(res, 404, { error: "File not found", offline: false });
    }
    return;
  }

  if (st.isDirectory()) {
    sendJson(res, 400, { error: "Specified path is a directory" });
    return;
  }

  const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : null;
  const resolved = resolveByteRange(rangeHeader, st.size, { bypassMaxChunk: true });
  if (!resolved.ok) {
    res.writeHead(416, { "Content-Range": `bytes */${st.size}` });
    res.end();
    return;
  }

  const { start, end, status, contentLength } = resolved.range;
  const headers: http.OutgoingHttpHeaders = {
    "Accept-Ranges": "bytes",
    "Content-Length": contentLength.toString(),
    "Content-Type": getMediaMimeType(parsed.resolvedPath),
    "Cache-Control": "public, max-age=86400, immutable",
  };
  if (status === 206) {
    headers["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
  }

  if (req.method === "HEAD" || contentLength === 0) {
    res.writeHead(status, headers);
    res.end();
    return;
  }

  res.writeHead(status, headers);
  const stream = fs.createReadStream(parsed.resolvedPath, {
    start,
    end,
    highWaterMark: 256 * 1024,
  });

  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };
  req.on("close", cleanup);
  req.on("error", cleanup);
  res.on("close", cleanup);
  res.on("error", cleanup);
  stream.on("error", () => {
    cleanup();
    if (!res.writableEnded && !res.destroyed) {
      res.destroy();
    }
  });
  stream.pipe(res);
}

async function handleMkdir(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readJsonBody(req);
  const rawPath = typeof body.path === "string" ? body.path : "";
  const parsed = parseBridgeTargetPath(rawPath);
  if (!parsed.ok) {
    sendJson(res, 400, { error: parsed.error });
    return;
  }

  if (!(await isDriveRootOnline(parsed.driveRoot))) {
    sendJson(res, 503, { error: `External drive ${parsed.driveRoot} is offline`, offline: true });
    return;
  }

  try {
    await fs.promises.mkdir(parsed.resolvedPath, { recursive: true });
    sendJson(res, 200, { ok: true, resolvedPath: parsed.resolvedPath });
  } catch (err) {
    const offline = isDisconnectError(err) || !(await isDriveRootOnline(parsed.driveRoot));
    const message = err instanceof Error ? err.message : "Failed to create folder";
    sendJson(res, offline ? 503 : 500, { error: message, offline });
  }
}

async function handleUpload(req: http.IncomingMessage, url: URL, res: http.ServerResponse): Promise<void> {
  const rawDir = url.searchParams.get("dir") || "";
  const fileName = url.searchParams.get("fileName") || "";
  const parsed = parseBridgeTargetPath(rawDir);
  if (!parsed.ok || !fileName) {
    sendJson(res, 400, { error: !parsed.ok ? parsed.error : "Missing fileName" });
    return;
  }

  if (!(await isDriveRootOnline(parsed.driveRoot))) {
    sendJson(res, 503, { error: `External drive ${parsed.driveRoot} is offline`, offline: true });
    return;
  }

  try {
    await fs.promises.mkdir(parsed.resolvedPath, { recursive: true });
    const destFile = findUniqueFilePath(parsed.resolvedPath, path.win32.basename(fileName), path.win32);
    const writeStream = fs.createWriteStream(destFile);
    try {
      await pipeline(req, writeStream);
    } catch (streamErr) {
      await fs.promises.unlink(destFile).catch(() => {});
      throw streamErr;
    }
    const st = await fs.promises.stat(destFile);
    sendJson(res, 200, {
      ok: true,
      destFile,
      fileName: path.win32.basename(destFile),
      size: st.size,
      mtimeMs: st.mtimeMs,
    });
  } catch (err) {
    const offline = isDisconnectError(err) || !(await isDriveRootOnline(parsed.driveRoot));
    const message = err instanceof Error ? err.message : "Failed to write file";
    sendJson(res, offline ? 503 : 500, { error: message, offline });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${BRIDGE_HOST}:${BRIDGE_PORT}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "media-gallery-drive-bridge",
        pid: process.pid,
        supervised: IS_SUPERVISED,
        uptimeSec: Math.floor(process.uptime()),
      });
      return;
    }

    if (!isAuthorizedRequest(req)) {
      sendJson(res, 401, { error: "Unauthorized bridge request" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/drives") {
      await handleDrives(res);
    } else if (req.method === "GET" && url.pathname === "/stat") {
      await handleStat(url, res);
    } else if (req.method === "GET" && url.pathname === "/list") {
      await handleList(url, res);
    } else if (req.method === "GET" && url.pathname === "/walk") {
      await handleWalk(url, res);
    } else if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/file") {
      await handleFile(req, url, res);
    } else if (req.method === "POST" && url.pathname === "/mkdir") {
      await handleMkdir(req, res);
    } else if (req.method === "POST" && url.pathname === "/upload") {
      await handleUpload(req, url, res);
    } else {
      sendJson(res, 404, { error: "Not found" });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal bridge error";
    if (!res.headersSent && !res.destroyed && !res.writableEnded) {
      sendJson(res, 500, { error: message });
    } else if (!res.destroyed && !res.writableEnded) {
      res.destroy();
    }
  }
});

// Keep streaming video downloads and large directory walks from hitting default HTTP request timeouts
server.requestTimeout = 0;
server.headersTimeout = 30_000;
server.keepAliveTimeout = 15_000;

server.on("clientError", (_err, socket) => {
  if (socket && !socket.destroyed) {
    socket.destroy();
  }
});

server.on("error", (err) => {
  console.error("[DriveBridge] HTTP server error:", err);
  if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
    process.exit(1);
  }
});

process.on("uncaughtException", (err) => {
  console.error("[DriveBridge] Uncaught exception (kept alive):", err);
});

process.on("unhandledRejection", (reason) => {
  console.error("[DriveBridge] Unhandled rejection (kept alive):", reason);
});

server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
  console.log(
    `[DriveBridge] Listening on http://${BRIDGE_HOST}:${BRIDGE_PORT} (PID ${process.pid}, supervised=${IS_SUPERVISED})`
  );
});

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
