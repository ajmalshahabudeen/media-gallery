import { beforeEach, describe, expect, test } from "bun:test";
import {
  clearRedgifsSession,
  getCachedRedgifsToken,
  getCachedRedgifsUserAgent,
  loadRedgifsSession,
  REDGIFS_SESSION_KEY,
  resetRedgifsSessionCacheForTest,
  saveRedgifsAccountSession,
  saveRedgifsGuestSession,
  type RedgifsAsyncStorageAdapter,
  type RedgifsSecureStorageAdapter,
} from "./redgifs-auth";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

function createMemoryAsyncStore(
  initial: Record<string, string> = {}
): RedgifsAsyncStorageAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => {
      data.set(k, v);
    },
    removeItem: async (k) => {
      data.delete(k);
    },
  };
}

function createMemorySecureStore(opts?: {
  initial?: Record<string, string>;
  throwOnSet?: boolean;
}): RedgifsSecureStorageAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(opts?.initial || {}));
  return {
    data,
    getItemAsync: async (k) => data.get(k) ?? null,
    setItemAsync: async (k, v) => {
      if (opts?.throwOnSet) {
        throw new Error("Value exceeds SecureStore 2048-byte limit");
      }
      data.set(k, v);
    },
    deleteItemAsync: async (k) => {
      data.delete(k);
    },
  };
}

describe("redgifs-auth persistence", () => {
  beforeEach(() => {
    resetRedgifsSessionCacheForTest();
  });

  test("persists account session in AsyncStorage across app restart even if SecureStore fails", async () => {
    const asyncStore = createMemoryAsyncStore();
    // Pre-populate stale guest entry in SecureStore and simulate 2KB write failure on account save
    const secureStore = createMemorySecureStore({
      initial: {
        [REDGIFS_SESSION_KEY]: JSON.stringify({
          connected: true,
          mode: "guest",
          token: null,
          username: null,
          userAgent: null,
          connectedAt: "2026-01-01T00:00:00.000Z",
        }),
      },
      throwOnSet: true,
    });

    const userJwt = makeJwt({
      sub: "user/creator_one",
      username: "creator_one",
      scopes: "read write",
    });

    const saved = await saveRedgifsAccountSession(
      `Bearer ${userJwt}`,
      "creator_one",
      "Mozilla/5.0 TestAgent",
      { asyncStore, secureStore }
    );
    expect(saved.connected).toBe(true);
    expect(saved.mode).toBe("account");
    expect(saved.username).toBe("creator_one");
    expect(secureStore.data.has(REDGIFS_SESSION_KEY)).toBe(false);

    // Simulate closing and reopening the app (clearing RAM cache)
    resetRedgifsSessionCacheForTest();
    const reloaded = await loadRedgifsSession({ adapters: { asyncStore, secureStore } });

    expect(reloaded.connected).toBe(true);
    expect(reloaded.mode).toBe("account");
    expect(reloaded.token).toBe(userJwt);
    expect(reloaded.username).toBe("creator_one");
    expect(reloaded.userAgent).toBe("Mozilla/5.0 TestAgent");
    expect(getCachedRedgifsToken()).toBe(userJwt);
    expect(getCachedRedgifsUserAgent()).toBe("Mozilla/5.0 TestAgent");
  });

  test("migrates legacy SecureStore-only session into AsyncStorage on load", async () => {
    const userJwt = makeJwt({ sub: "user/legacy", username: "legacy_user" });
    const asyncStore = createMemoryAsyncStore();
    const secureStore = createMemorySecureStore({
      initial: {
        [REDGIFS_SESSION_KEY]: JSON.stringify({
          connected: true,
          mode: "account",
          token: userJwt,
          username: "legacy_user",
          userAgent: "LegacyUA/1.0",
          connectedAt: "2026-01-01T00:00:00.000Z",
        }),
      },
    });

    const loaded = await loadRedgifsSession({ adapters: { asyncStore, secureStore } });
    expect(loaded.connected).toBe(true);
    expect(loaded.mode).toBe("account");
    expect(loaded.username).toBe("legacy_user");
    expect(asyncStore.data.has(REDGIFS_SESSION_KEY)).toBe(true);
  });

  test("persists guest session and clears both stores on disconnect", async () => {
    const asyncStore = createMemoryAsyncStore();
    const secureStore = createMemorySecureStore();

    await saveRedgifsGuestSession({ asyncStore, secureStore });
    resetRedgifsSessionCacheForTest();

    const loaded = await loadRedgifsSession({ adapters: { asyncStore, secureStore } });
    expect(loaded.connected).toBe(true);
    expect(loaded.mode).toBe("guest");

    const cleared = await clearRedgifsSession({ asyncStore, secureStore });
    expect(cleared.connected).toBe(false);
    expect(asyncStore.data.has(REDGIFS_SESSION_KEY)).toBe(false);
    expect(secureStore.data.has(REDGIFS_SESSION_KEY)).toBe(false);
  });

  test("rejects temporary guest JWT in saveRedgifsAccountSession and purges stale client JWT", async () => {
    const guestJwt = makeJwt({
      sub: "client/1823c31f7d3-745a-6589-0005-d8e8fe0a44c2",
      scopes: "read",
    });
    const asyncStore = createMemoryAsyncStore({
      [REDGIFS_SESSION_KEY]: JSON.stringify({
        connected: true,
        mode: "account",
        token: guestJwt,
        username: null,
      }),
    });
    const secureStore = createMemorySecureStore();

    await expect(
      saveRedgifsAccountSession(guestJwt, null, null, { asyncStore, secureStore })
    ).rejects.toThrow();

    const loaded = await loadRedgifsSession({ adapters: { asyncStore, secureStore } });
    expect(loaded.connected).toBe(false);
    expect(loaded.mode).toBe("none");
    expect(asyncStore.data.has(REDGIFS_SESSION_KEY)).toBe(false);
  });
});
