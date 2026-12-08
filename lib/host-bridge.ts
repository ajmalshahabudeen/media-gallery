import {
  DEFAULT_HOST_BRIDGE_PORT,
  DEFAULT_HOST_BRIDGE_TOKEN,
} from "@/scripts/drive-bridge-utils";

export interface BridgeDriveInfo {
  id: string;
  letter: string;
  label: string;
  basePath: string;
}

export interface BridgeStatResult {
  reachable: boolean;
  exists: boolean;
  offline: boolean;
  isDirectory: boolean;
  isFile: boolean;
  size: number;
  mtimeMs: number;
  resolvedPath?: string;
  error?: string;
}

let cachedActiveBridgeUrl: { url: string; expiresAt: number } | null = null;

export function isHostBridgeDisabled(): boolean {
  const raw = (process.env.HOST_BRIDGE_URL || "").trim().toLowerCase();
  return raw === "off" || raw === "disabled" || raw === "false" || raw === "0";
}

/**
 * Determine whether a user-configured path targets a Windows drive or legacy /host_drives mount.
 */
export function isWindowsOrHostDrivePath(rawPath: string): boolean {
  if (!rawPath) return false;
  const norm = rawPath.replace(/\\/g, "/").trim();
  return (
    /^[a-zA-Z]:([/\\]|$)/.test(norm) ||
    /^\/host_drives\/[a-zA-Z](\/|$)/.test(norm) ||
    /^\/run\/desktop\/mnt\/host\/[a-zA-Z](\/|$)/.test(norm) ||
    /^\/mnt\/[a-zA-Z](\/|$)/.test(norm)
  );
}

/**
 * Use the HTTP Host Drive Bridge when running in Linux/Kiri containers for Windows drive paths
 * (native Windows processes already read NTFS directly via node:fs).
 */
export function shouldUseHostBridgeForPath(rawPath: string): boolean {
  if (isHostBridgeDisabled()) return false;
  if (process.platform === "win32" && !process.env.HOST_BRIDGE_URL) {
    return false;
  }
  return isWindowsOrHostDrivePath(rawPath);
}

export function getBridgeCandidateUrls(): string[] {
  if (isHostBridgeDisabled()) return [];

  const envUrl = (process.env.HOST_BRIDGE_URL || "").trim().replace(/\/+$/, "");
  const port = Number(process.env.HOST_BRIDGE_PORT || DEFAULT_HOST_BRIDGE_PORT);
  const candidates: string[] = [];

  if (cachedActiveBridgeUrl && cachedActiveBridgeUrl.expiresAt > Date.now()) {
    candidates.push(cachedActiveBridgeUrl.url);
  }
  if (envUrl) {
    candidates.push(envUrl);
    if (envUrl.includes("host.docker.internal")) {
      candidates.push(envUrl.replace("host.docker.internal", "host.kiri.internal"));
    }
  } else {
    candidates.push(`http://host.docker.internal:${port}`);
    candidates.push(`http://host.kiri.internal:${port}`);
    if (process.platform === "win32") {
      candidates.push(`http://127.0.0.1:${port}`);
    }
  }

  return Array.from(new Set(candidates));
}

function getBridgeToken(): string {
  return process.env.HOST_BRIDGE_TOKEN || DEFAULT_HOST_BRIDGE_TOKEN;
}

/**
 * Execute an HTTP request against the first reachable Windows Host Drive Bridge URL.
 * Only bounds the initial response headers with `connectTimeoutMs` so long video streams aren't cut off.
 * Retries idempotent GET/HEAD requests briefly on fast socket/relay resets.
 */
async function bridgeFetch(
  pathAndQuery: string,
  init: RequestInit = {},
  connectTimeoutMs = 4000,
  retries = 1
): Promise<{ reachable: boolean; response?: Response }> {
  const candidates = getBridgeCandidateUrls();
  if (candidates.length === 0) return { reachable: false };

  const headers = new Headers(init.headers);
  headers.set("X-Bridge-Token", getBridgeToken());
  const method = (init.method || "GET").toUpperCase();
  const maxAttempts = method === "GET" || method === "HEAD" ? 1 + Math.max(0, retries) : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const roundStartedAt = Date.now();
    for (const baseUrl of candidates) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), connectTimeoutMs);

      const externalSignal = init.signal;
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          clearTimeout(timer);
          return { reachable: false };
        }
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        const response = await fetch(`${baseUrl}${pathAndQuery}`, {
          ...init,
          headers,
          signal: controller.signal,
          cache: "no-store",
        });
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
        cachedActiveBridgeUrl = { url: baseUrl, expiresAt: Date.now() + 30_000 };
        return { reachable: true, response };
      } catch {
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
        if (cachedActiveBridgeUrl?.url === baseUrl) {
          cachedActiveBridgeUrl = null;
        }
        if (externalSignal?.aborted) {
          return { reachable: false };
        }
      }
    }

    const roundElapsed = Date.now() - roundStartedAt;
    if (attempt + 1 < maxAttempts && roundElapsed < Math.max(1500, connectTimeoutMs * 0.75)) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    } else {
      break;
    }
  }

  return { reachable: false };
}

export async function bridgeGetDrives(): Promise<BridgeDriveInfo[] | null> {
  if (isHostBridgeDisabled()) return null;
  const res = await bridgeFetch("/drives", { method: "GET" }, 2000);
  if (!res.reachable || !res.response || !res.response.ok) return null;
  try {
    const data = (await res.response.json()) as { drives?: BridgeDriveInfo[] };
    return Array.isArray(data.drives) ? data.drives : [];
  } catch {
    return null;
  }
}

export async function bridgeStat(targetPath: string, timeoutMs = 4000): Promise<BridgeStatResult> {
  const res = await bridgeFetch(
    `/stat?path=${encodeURIComponent(targetPath)}`,
    { method: "GET" },
    timeoutMs
  );
  if (!res.reachable || !res.response) {
    return {
      reachable: false,
      exists: false,
      offline: false,
      isDirectory: false,
      isFile: false,
      size: 0,
      mtimeMs: 0,
    };
  }

  try {
    const data = (await res.response.json()) as Partial<BridgeStatResult>;
    return {
      reachable: true,
      exists: Boolean(data.exists),
      offline: Boolean(data.offline) || res.response.status === 503,
      isDirectory: Boolean(data.isDirectory),
      isFile: Boolean(data.isFile),
      size: typeof data.size === "number" ? data.size : 0,
      mtimeMs: typeof data.mtimeMs === "number" ? data.mtimeMs : 0,
      resolvedPath: data.resolvedPath,
      error: data.error,
    };
  } catch {
    return {
      reachable: true,
      exists: false,
      offline: res.response.status === 503,
      isDirectory: false,
      isFile: false,
      size: 0,
      mtimeMs: 0,
    };
  }
}

export async function bridgeListSubfolders(targetPath: string): Promise<{
  reachable: boolean;
  offline: boolean;
  folders: { name: string }[];
  error?: string;
}> {
  const res = await bridgeFetch(`/list?path=${encodeURIComponent(targetPath)}`, { method: "GET" }, 3000);
  if (!res.reachable || !res.response) {
    return { reachable: false, offline: false, folders: [] };
  }
  try {
    const data = (await res.response.json()) as {
      folders?: { name: string }[];
      offline?: boolean;
      error?: string;
    };
    return {
      reachable: true,
      offline: Boolean(data.offline) || res.response.status === 503,
      folders: Array.isArray(data.folders) ? data.folders : [],
      error: data.error,
    };
  } catch {
    return { reachable: true, offline: res.response.status === 503, folders: [] };
  }
}

export async function bridgeMkdir(targetPath: string): Promise<{
  reachable: boolean;
  ok: boolean;
  offline: boolean;
  resolvedPath?: string;
  error?: string;
}> {
  const res = await bridgeFetch(
    "/mkdir",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: targetPath }),
    },
    3000
  );
  if (!res.reachable || !res.response) {
    return { reachable: false, ok: false, offline: false };
  }
  try {
    const data = (await res.response.json()) as {
      ok?: boolean;
      offline?: boolean;
      resolvedPath?: string;
      error?: string;
    };
    return {
      reachable: true,
      ok: res.response.ok && Boolean(data.ok),
      offline: Boolean(data.offline) || res.response.status === 503,
      resolvedPath: data.resolvedPath,
      error: data.error,
    };
  } catch {
    return { reachable: true, ok: false, offline: res.response.status === 503 };
  }
}

export async function bridgeUploadFile(
  dirPath: string,
  fileName: string,
  buffer: Buffer
): Promise<{
  reachable: boolean;
  ok: boolean;
  offline: boolean;
  destFile?: string;
  fileName?: string;
  size?: number;
  mtimeMs?: number;
  error?: string;
}> {
  const res = await bridgeFetch(
    `/upload?dir=${encodeURIComponent(dirPath)}&fileName=${encodeURIComponent(fileName)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": buffer.length.toString(),
      },
      body: new Uint8Array(buffer),
    },
    60_000
  );
  if (!res.reachable || !res.response) {
    return { reachable: false, ok: false, offline: false };
  }
  try {
    const data = (await res.response.json()) as {
      ok?: boolean;
      offline?: boolean;
      destFile?: string;
      fileName?: string;
      size?: number;
      mtimeMs?: number;
      error?: string;
    };
    return {
      reachable: true,
      ok: res.response.ok && Boolean(data.ok),
      offline: Boolean(data.offline) || res.response.status === 503,
      destFile: data.destFile,
      fileName: data.fileName,
      size: data.size,
      mtimeMs: data.mtimeMs,
      error: data.error,
    };
  } catch {
    return { reachable: true, ok: false, offline: res.response.status === 503 };
  }
}

export async function bridgeOpenFileResponse(
  targetPath: string,
  method: "GET" | "HEAD",
  rangeHeader?: string | null,
  signal?: AbortSignal
): Promise<{ reachable: boolean; response?: Response }> {
  const headers: Record<string, string> = {};
  if (rangeHeader) {
    headers.Range = rangeHeader;
  }
  return await bridgeFetch(
    `/file?path=${encodeURIComponent(targetPath)}`,
    { method, headers, signal },
    8000
  );
}
