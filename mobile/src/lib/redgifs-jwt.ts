export interface RedgifsJwtPayload {
  iss?: string;
  sub?: string;
  aud?: string;
  azp?: string;
  scopes?: string | string[];
  username?: string;
  name?: string;
  email?: string;
  anonymous?: boolean;
  isGuest?: boolean;
  exp?: number;
  [key: string]: unknown;
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(padded);
    try {
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return binary;
    }
  }
  const buf = (globalThis as { Buffer?: { from: (v: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
  if (buf) {
    return buf.from(padded, "base64").toString("utf8");
  }
  throw new Error("No base64 decoder available");
}

export function decodeRedgifsJwtPayload(token: string): RedgifsJwtPayload | null {
  if (typeof token !== "string") return null;
  const cleaned = token.replace(/^Bearer\s+/i, "").trim();
  const parts = cleaned.split(".");
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const json = decodeBase64Url(parts[1]);
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as RedgifsJwtPayload;
  } catch {
    return null;
  }
}

/**
 * RedGifs' /v2/auth/temporary endpoint issues JWTs whose `sub` starts with
 * `"client/<uuid>"` and `scopes` is `"read"`. Those are anonymous guest tokens
 * automatically fetched by redgifs.com on page load and MUST NOT be captured
 * as a logged-in user account.
 */
export function isGuestRedgifsPayload(payload: RedgifsJwtPayload | null): boolean {
  if (!payload) return true;
  if (payload.anonymous === true || payload.isGuest === true) return true;

  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  const subLower = sub.toLowerCase();
  if (
    subLower.startsWith("client/") ||
    subLower.includes("temporary") ||
    subLower.includes("guest") ||
    subLower === "anon" ||
    subLower === "anonymous"
  ) {
    return true;
  }

  const hasUserIdentity =
    (typeof payload.username === "string" && payload.username.trim().length > 0) ||
    (typeof payload.email === "string" && payload.email.trim().length > 0) ||
    (typeof payload.name === "string" && payload.name.trim().length > 0) ||
    sub.length > 0;

  if (!hasUserIdentity) return true;

  return false;
}

export function isGuestRedgifsToken(token: string): boolean {
  const payload = decodeRedgifsJwtPayload(token);
  return isGuestRedgifsPayload(payload);
}

export function extractRedgifsUsername(token: string): string | null {
  const payload = decodeRedgifsJwtPayload(token);
  if (!payload || isGuestRedgifsPayload(payload)) return null;

  if (typeof payload.username === "string" && payload.username.trim()) {
    return payload.username.trim();
  }
  if (typeof payload.name === "string" && payload.name.trim()) {
    return payload.name.trim();
  }
  if (typeof payload.sub === "string" && payload.sub.trim()) {
    const sub = payload.sub.trim();
    return sub.replace(/^user\//i, "");
  }
  return null;
}
