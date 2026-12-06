import { extractRedgifsUsername, isGuestRedgifsToken } from "./redgifs-jwt";

export const REDGIFS_SESSION_KEY = "media_gallery_redgifs_session_v1";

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

export interface RedgifsAsyncStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export interface RedgifsSecureStorageAdapter {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

export interface RedgifsStorageAdapters {
  asyncStore?: RedgifsAsyncStorageAdapter | null;
  secureStore?: RedgifsSecureStorageAdapter | null;
}

function getDefaultAsyncStore(): RedgifsAsyncStorageAdapter | null {
  try {
    const mod = require("@react-native-async-storage/async-storage");
    const store = mod?.default ?? mod;
    if (store && typeof store.getItem === "function" && typeof store.setItem === "function") {
      return store as RedgifsAsyncStorageAdapter;
    }
    return null;
  } catch {
    return null;
  }
}

function getDefaultSecureStore(): RedgifsSecureStorageAdapter | null {
  try {
    const mod = require("expo-secure-store");
    if (mod && typeof mod.getItemAsync === "function" && typeof mod.setItemAsync === "function") {
      return mod as RedgifsSecureStorageAdapter;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveAdapters(adapters?: RedgifsStorageAdapters) {
  return {
    asyncStore: adapters && "asyncStore" in adapters ? adapters.asyncStore ?? null : getDefaultAsyncStore(),
    secureStore: adapters && "secureStore" in adapters ? adapters.secureStore ?? null : getDefaultSecureStore(),
  };
}

let memorySession: RedgifsSessionState | null = null;
let hasLoadedFromStorage = false;

export function resetRedgifsSessionCacheForTest(): void {
  memorySession = null;
  hasLoadedFromStorage = false;
}

export function getCachedRedgifsSessionLoaded(): boolean {
  return hasLoadedFromStorage;
}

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

function parseSessionPayload(raw: string): {
  session: RedgifsSessionState;
  corruptedAccountToken: boolean;
} {
  const parsed = JSON.parse(raw) as Partial<RedgifsSessionState>;
  const token = typeof parsed.token === "string" && parsed.token.length > 0 ? parsed.token : null;

  // Self-heal if an earlier version erroneously saved an anonymous `client/...` guest JWT as "account"
  if (parsed.mode === "account" && (!token || isGuestRedgifsToken(token))) {
    return {
      session: EMPTY_REDGIFS_SESSION,
      corruptedAccountToken: true,
    };
  }

  return {
    corruptedAccountToken: false,
    session: {
      connected: !!parsed.connected,
      mode: parsed.mode === "account" || parsed.mode === "guest" ? parsed.mode : "none",
      token,
      username: typeof parsed.username === "string" ? parsed.username : null,
      userAgent: typeof parsed.userAgent === "string" ? parsed.userAgent : null,
      connectedAt: typeof parsed.connectedAt === "string" ? parsed.connectedAt : null,
    },
  };
}

async function persistSession(
  next: RedgifsSessionState,
  adapters?: RedgifsStorageAdapters
): Promise<void> {
  const { asyncStore, secureStore } = resolveAdapters(adapters);
  const serialized = JSON.stringify(next);

  // Primary app-side store: AsyncStorage (never fails on Android SecureStore's 2KB JWT+UA limit)
  if (asyncStore) {
    try {
      await asyncStore.setItem(REDGIFS_SESSION_KEY, serialized);
    } catch {
      // ignore if unavailable
    }
  }

  // Secondary best-effort encrypted store mirror; delete stale entry if mirror write fails
  if (secureStore) {
    try {
      await secureStore.setItemAsync(REDGIFS_SESSION_KEY, serialized);
    } catch {
      await secureStore.deleteItemAsync(REDGIFS_SESSION_KEY).catch(() => {});
    }
  }
}

export async function loadRedgifsSession(opts?: {
  forceReload?: boolean;
  adapters?: RedgifsStorageAdapters;
}): Promise<RedgifsSessionState> {
  if (!opts?.forceReload && hasLoadedFromStorage && memorySession) {
    return memorySession;
  }

  const { asyncStore, secureStore } = resolveAdapters(opts?.adapters);

  try {
    let raw: string | null = null;
    let cameFromSecureOnly = false;

    if (asyncStore) {
      raw = await asyncStore.getItem(REDGIFS_SESSION_KEY).catch(() => null);
    }
    if (!raw && secureStore) {
      raw = await secureStore.getItemAsync(REDGIFS_SESSION_KEY).catch(() => null);
      if (raw) {
        cameFromSecureOnly = true;
      }
    }

    if (!raw) {
      memorySession = EMPTY_REDGIFS_SESSION;
      hasLoadedFromStorage = true;
      return memorySession;
    }

    const { session, corruptedAccountToken } = parseSessionPayload(raw);
    if (corruptedAccountToken) {
      memorySession = EMPTY_REDGIFS_SESSION;
      hasLoadedFromStorage = true;
      await asyncStore?.removeItem(REDGIFS_SESSION_KEY).catch(() => {});
      await secureStore?.deleteItemAsync(REDGIFS_SESSION_KEY).catch(() => {});
      return memorySession;
    }

    memorySession = session;
    hasLoadedFromStorage = true;

    // Migrate legacy SecureStore-only sessions into AsyncStorage so they survive reliably
    if (cameFromSecureOnly && session.connected && asyncStore) {
      await asyncStore.setItem(REDGIFS_SESSION_KEY, JSON.stringify(session)).catch(() => {});
    }

    return memorySession;
  } catch {
    memorySession = EMPTY_REDGIFS_SESSION;
    hasLoadedFromStorage = true;
    return memorySession;
  }
}

export async function saveRedgifsAccountSession(
  token: string,
  username?: string | null,
  userAgent?: string | null,
  adapters?: RedgifsStorageAdapters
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
  hasLoadedFromStorage = true;
  await persistSession(next, adapters);
  return next;
}

export async function saveRedgifsGuestSession(
  adapters?: RedgifsStorageAdapters
): Promise<RedgifsSessionState> {
  const next: RedgifsSessionState = {
    connected: true,
    mode: "guest",
    token: null,
    username: null,
    userAgent: null,
    connectedAt: new Date().toISOString(),
  };
  memorySession = next;
  hasLoadedFromStorage = true;
  await persistSession(next, adapters);
  return next;
}

export async function clearRedgifsSession(
  adapters?: RedgifsStorageAdapters
): Promise<RedgifsSessionState> {
  const { asyncStore, secureStore } = resolveAdapters(adapters);
  memorySession = EMPTY_REDGIFS_SESSION;
  hasLoadedFromStorage = true;
  if (asyncStore) {
    await asyncStore.removeItem(REDGIFS_SESSION_KEY).catch(() => {});
  }
  if (secureStore) {
    await secureStore.deleteItemAsync(REDGIFS_SESSION_KEY).catch(() => {});
  }
  return EMPTY_REDGIFS_SESSION;
}
