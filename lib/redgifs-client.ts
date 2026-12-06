import { spawn } from "node:child_process";
import path from "node:path";
import { getCache, setCache } from "@/lib/redis";
import { isAllowedRedgifsMediaUrl } from "@/lib/adult-policy-shared";

const REDGIFS_SERVICE_URL =
  process.env.REDGIFS_SERVICE_URL || "http://127.0.0.1:38480";

export interface RedgifsItemDTO {
  id: string;
  username: string;
  verified: boolean;
  likes: number;
  views: number;
  duration: number;
  hasAudio: boolean;
  width: number;
  height: number;
  tags: string[];
  avgColor?: string | null;
  createdAt?: string | null;
  urls: {
    hd?: string | null;
    sd?: string | null;
    poster?: string | null;
    thumbnail?: string | null;
    vthumbnail?: string | null;
    webUrl: string;
  };
}

export interface RedgifsFeedResult {
  items: RedgifsItemDTO[];
  page: number;
  pages: number;
  total: number;
  authMode?: string;
  mode?: string;
  suggestions?: { name: string; count: number }[];
  niches?: { id: string; name: string; gifs: number; subscribers: number; thumbnail?: string }[];
  creators?: {
    username: string;
    name?: string | null;
    verified?: boolean;
    followers?: number;
    gifs?: number;
    thumbnail?: string | null;
  }[];
  creator?: {
    username: string;
    name?: string | null;
    verified?: boolean;
    followers?: number;
    thumbnail?: string | null;
  };
}

function getPythonBinary(): string {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  return process.platform === "win32" ? "python" : "python3";
}

function runPythonCli(action: "feed" | "search" | "gif", params: Record<string, unknown>): Promise<RedgifsFeedResult> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(process.cwd(), "scripts", "redgifs_service.py");
    const child = spawn(
      getPythonBinary(),
      [scriptPath, "--cli", action, "--params", JSON.stringify(params)],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("RedGifs Python service timed out"));
    }, 30000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr || `redgifs_service exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as RedgifsFeedResult);
      } catch {
        reject(new Error("Invalid JSON returned by redgifs_service"));
      }
    });
  });
}

async function callRedgifsPythonService(
  endpoint: string,
  cliAction: "feed" | "search" | "gif",
  params: Record<string, unknown>,
  userToken?: string | null,
  userAgent?: string | null
): Promise<RedgifsFeedResult> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && k !== "userToken" && k !== "userAgent") {
      qs.set(k, String(v));
    }
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (userToken) {
    headers["X-Redgifs-Token"] = userToken;
  }
  if (userAgent) {
    headers["X-Redgifs-User-Agent"] = userAgent;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(`${REDGIFS_SERVICE_URL}${endpoint}?${qs.toString()}`, {
      headers,
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);

    if (res.ok) {
      return (await res.json()) as RedgifsFeedResult;
    }
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `RedGifs daemon responded with ${res.status}`);
  } catch (err) {
    // Local dev fallback when daemon isn't running on port 38480
    const isConnErr =
      err instanceof Error &&
      (err.message.includes("ECONNREFUSED") ||
        err.message.includes("fetch failed") ||
        err.message.includes("Unable to connect"));
    if (!isConnErr) {
      throw err;
    }
    return runPythonCli(cliAction, {
      ...params,
      userToken: userToken || undefined,
      userAgent: userAgent || undefined,
    });
  }
}

export async function fetchRedgifsFeed(opts: {
  mode?: string;
  page?: number;
  count?: number;
  userToken?: string | null;
  userAgent?: string | null;
}): Promise<RedgifsFeedResult> {
  const mode = opts.mode || "trending";
  const page = Math.max(1, opts.page || 1);
  const count = Math.min(60, Math.max(1, opts.count || 30));

  const cacheKey = opts.userToken ? null : `redgifs:feed:${mode}:${page}:${count}`;
  if (cacheKey) {
    const cached = await getCache<RedgifsFeedResult>(cacheKey);
    if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
      return cached;
    }
  }

  const data = await callRedgifsPythonService(
    "/feed",
    "feed",
    { mode, page, count },
    opts.userToken,
    opts.userAgent
  );

  if (cacheKey && Array.isArray(data.items) && data.items.length > 0) {
    await setCache(cacheKey, data, 180);
  }
  return data;
}

export async function searchRedgifs(opts: {
  q: string;
  mode?: string;
  order?: string;
  page?: number;
  count?: number;
  userToken?: string | null;
  userAgent?: string | null;
}): Promise<RedgifsFeedResult> {
  const q = (opts.q || "").trim();
  const mode = opts.mode || "gifs";
  const order = opts.order || "trending";
  const page = Math.max(1, opts.page || 1);
  const count = Math.min(60, Math.max(1, opts.count || 30));

  const cacheKey = opts.userToken
    ? null
    : `redgifs:search:${mode}:${order}:${page}:${count}:${q.toLowerCase()}`;
  if (cacheKey) {
    const cached = await getCache<RedgifsFeedResult>(cacheKey);
    const hasCachedData =
      cached &&
      ((cached.items?.length ?? 0) > 0 ||
        (cached.suggestions?.length ?? 0) > 0 ||
        (cached.niches?.length ?? 0) > 0 ||
        (cached.creators?.length ?? 0) > 0);
    if (hasCachedData && cached) return cached;
  }

  const data = await callRedgifsPythonService(
    "/search",
    "search",
    { q, mode, order, page, count },
    opts.userToken,
    opts.userAgent
  );

  const hasResultData =
    (data.items?.length ?? 0) > 0 ||
    (data.suggestions?.length ?? 0) > 0 ||
    (data.niches?.length ?? 0) > 0 ||
    (data.creators?.length ?? 0) > 0;
  if (cacheKey && hasResultData) {
    await setCache(cacheKey, data, 180);
  }
  return data;
}

/**
 * Proxies RedGifs CDN video/image streams either through the warm scrazzz/redgifs
 * service or directly with matching RedGifs headers when running in local dev.
 */
export async function proxyRedgifsStream(opts: {
  url: string;
  method: "GET" | "HEAD";
  rangeHeader: string | null;
  userToken?: string | null;
  signal: AbortSignal;
}): Promise<Response> {
  if (!isAllowedRedgifsMediaUrl(opts.url)) {
    return new Response(JSON.stringify({ error: "Invalid RedGifs URL" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const headers: Record<string, string> = {};
  if (opts.rangeHeader) headers.Range = opts.rangeHeader;
  if (opts.userToken) headers["X-Redgifs-Token"] = opts.userToken;

  const target = `${REDGIFS_SERVICE_URL}/stream?url=${encodeURIComponent(opts.url)}`;
  try {
    return await fetch(target, {
      method: opts.method,
      headers,
      signal: opts.signal,
    });
  } catch {
    // Fallback for local dev outside Docker when Python daemon isn't running
    const directHeaders: Record<string, string> = {
      "User-Agent": "redgifs (https://github.com/scrazzz/redgifs 2.4.0) Python/3.12",
      Referer: "https://www.redgifs.com/",
      Origin: "https://www.redgifs.com",
    };
    if (opts.rangeHeader) directHeaders.Range = opts.rangeHeader;
    return await fetch(opts.url, {
      method: opts.method,
      headers: directHeaders,
      signal: opts.signal,
    });
  }
}
