import * as SecureStore from "expo-secure-store";
import { extractRedgifsUsername, isGuestRedgifsToken } from "./redgifs-jwt";

const REDGIFS_SESSION_KEY = "media_gallery_redgifs_session_v1";

export type RedgifsAuthMode = "none" | "guest" | "account";

export interface RedgifsSessionState {
  connected: boolean;
  mode: RedgifsAuthMode;
  token: string | null;
  username: string | null;
  userAgent: string | null;
  connectedAt: string | null;
}

export const EMPTY_REDGIFS_SESSION: RedgifsSessionState = {
  connected: false,
  mode: "none",
  token: null,
  username: null,
  userAgent: null,
  connectedAt: null,
};

let memorySession: RedgifsSessionState | null = null;

export function getCachedRedgifsToken(): string | null {
  return memorySession?.connected && memorySession.mode === "account"
    ? memorySession.token
    : null;
}

export function getCachedRedgifsUserAgent(): string | null {
  return memorySession?.connected && memorySession.mode === "account"
    ? memorySession.userAgent
    : null;
}

export async function loadRedgifsSession(): Promise<RedgifsSessionState> {
  if (memorySession) return memorySession;
  try {
    const raw = await SecureStore.getItemAsync(REDGIFS_SESSION_KEY);
    if (!raw) {
      memorySession = EMPTY_REDGIFS_SESSION;
      return memorySession;
    }
    const parsed = JSON.parse(raw) as Partial<RedgifsSessionState>;
    const token = typeof parsed.token === "string" && parsed.token.length > 0 ? parsed.token : null;
    // Self-heal if an earlier version erroneously saved an anonymous `client/...` guest JWT as "account"
    if (parsed.mode === "account" && (!token || isGuestRedgifsToken(token))) {
      memorySession = EMPTY_REDGIFS_SESSION;
      await SecureStore.deleteItemAsync(REDGIFS_SESSION_KEY).catch(() => {});
      return memorySession;
    }
    memorySession = {
      connected: !!parsed.connected,
      mode: parsed.mode === "account" || parsed.mode === "guest" ? parsed.mode : "none",
      token,
      username: typeof parsed.username === "string" ? parsed.username : null,
      userAgent: typeof parsed.userAgent === "string" ? parsed.userAgent : null,
      connectedAt: typeof parsed.connectedAt === "string" ? parsed.connectedAt : null,
    };
    return memorySession;
  } catch {
    memorySession = EMPTY_REDGIFS_SESSION;
    return memorySession;
  }
}

export async function saveRedgifsAccountSession(
  token: string,
  username?: string | null,
  userAgent?: string | null
): Promise<RedgifsSessionState> {
  const clean = token.replace(/^Bearer\s+/i, "").trim();
  if (!clean || isGuestRedgifsToken(clean)) {
    throw new Error("Ignored temporary RedGifs guest token");
  }
  const resolvedUsername = username?.trim() || extractRedgifsUsername(clean);
  const next: RedgifsSessionState = {
    connected: true,
    mode: "account",
    token: clean,
    username: resolvedUsername,
    userAgent: userAgent?.trim() || null,
    connectedAt: new Date().toISOString(),
  };
  memorySession = next;
  try {
    await SecureStore.setItemAsync(REDGIFS_SESSION_KEY, JSON.stringify(next));
  } catch {
    // keep in memory if secure store is unavailable
  }
  return next;
}

export async function saveRedgifsGuestSession(): Promise<RedgifsSessionState> {
  const next: RedgifsSessionState = {
    connected: true,
    mode: "guest",
    token: null,
    username: null,
    userAgent: null,
    connectedAt: new Date().toISOString(),
  };
  memorySession = next;
  try {
    await SecureStore.setItemAsync(REDGIFS_SESSION_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export async function clearRedgifsSession(): Promise<RedgifsSessionState> {
  memorySession = EMPTY_REDGIFS_SESSION;
  try {
    await SecureStore.deleteItemAsync(REDGIFS_SESSION_KEY);
  } catch {
    // ignore
  }
  return EMPTY_REDGIFS_SESSION;
}
