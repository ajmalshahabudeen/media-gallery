import { describe, expect, test } from "bun:test";
import {
  ADULT_POLICY_KEY,
  ADULT_SETTINGS_KEY,
  loadAdultSettings,
  loadCachedAdultPolicy,
  saveAdultSettings,
  saveCachedAdultPolicy,
  type KeyValueStore,
} from "./adult-settings";
import type { AdultPolicyStatus } from "./reel-providers";

function createMemoryStore(initial: Record<string, string> = {}): KeyValueStore & {
  data: Map<string, string>;
} {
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

describe("adult-settings persistence", () => {
  test("saves and restores adult toggle and provider preferences across app restarts", async () => {
    const store = createMemoryStore();

    await saveAdultSettings(
      { adultContentEnabled: true, enabledAdultProviders: { redgifs: true } },
      store
    );
    expect(store.data.has(ADULT_SETTINGS_KEY)).toBe(true);

    const restored = await loadAdultSettings(store);
    expect(restored).toEqual({
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: true },
    });
  });

  test("handles missing or malformed settings JSON gracefully", async () => {
    const empty = createMemoryStore();
    expect(await loadAdultSettings(empty)).toEqual({
      adultContentEnabled: false,
      enabledAdultProviders: { redgifs: false },
    });

    const corrupt = createMemoryStore({ [ADULT_SETTINGS_KEY]: "{bad-json" });
    expect(await loadAdultSettings(corrupt)).toEqual({
      adultContentEnabled: false,
      enabledAdultProviders: { redgifs: false },
    });
  });

  test("caches and clears AdultPolicyStatus", async () => {
    const store = createMemoryStore();
    const policy: AdultPolicyStatus = {
      globalEnabled: true,
      userOverride: "inherit",
      effectiveAllowed: true,
      providers: [{ id: "redgifs", label: "RedGifs", enabled: true }],
      allowedProviderIds: ["redgifs"],
    };

    await saveCachedAdultPolicy(policy, store);
    expect(store.data.has(ADULT_POLICY_KEY)).toBe(true);
    expect(await loadCachedAdultPolicy(store)).toEqual(policy);

    await saveCachedAdultPolicy(null, store);
    expect(store.data.has(ADULT_POLICY_KEY)).toBe(false);
    expect(await loadCachedAdultPolicy(store)).toBeNull();
  });
});
