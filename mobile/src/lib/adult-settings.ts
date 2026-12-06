import type { AdultPolicyStatus } from "./reel-providers";

export const ADULT_SETTINGS_KEY = "media_gallery_adult_settings_v1";
export const ADULT_POLICY_KEY = "media_gallery_adult_policy_v1";

export interface AdultSettingsPersist {
  adultContentEnabled: boolean;
  enabledAdultProviders: Record<string, boolean>;
}

export interface KeyValueStore {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export const DEFAULT_ADULT_SETTINGS: AdultSettingsPersist = {
  adultContentEnabled: false,
  enabledAdultProviders: { redgifs: false },
};

function getDefaultAsyncStore(): KeyValueStore | null {
  try {
    const mod = require("@react-native-async-storage/async-storage");
    const store = mod?.default ?? mod;
    if (store && typeof store.getItem === "function" && typeof store.setItem === "function") {
      return store as KeyValueStore;
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeAdultSettings(raw: unknown): AdultSettingsPersist {
  if (!raw || typeof raw !== "object") {
    return {
      adultContentEnabled: false,
      enabledAdultProviders: { redgifs: false },
    };
  }
  const obj = raw as Partial<AdultSettingsPersist>;
  const providers: Record<string, boolean> = { redgifs: false };
  if (obj.enabledAdultProviders && typeof obj.enabledAdultProviders === "object") {
    for (const [key, val] of Object.entries(obj.enabledAdultProviders)) {
      if (typeof val === "boolean") {
        providers[key] = val;
      }
    }
  }
  return {
    adultContentEnabled: !!obj.adultContentEnabled,
    enabledAdultProviders: providers,
  };
}

export async function loadAdultSettings(
  store: KeyValueStore | null = getDefaultAsyncStore()
): Promise<AdultSettingsPersist> {
  if (!store) return normalizeAdultSettings(null);
  try {
    const raw = await store.getItem(ADULT_SETTINGS_KEY);
    if (!raw) return normalizeAdultSettings(null);
    return normalizeAdultSettings(JSON.parse(raw));
  } catch {
    return normalizeAdultSettings(null);
  }
}

export async function saveAdultSettings(
  settings: AdultSettingsPersist,
  store: KeyValueStore | null = getDefaultAsyncStore()
): Promise<AdultSettingsPersist> {
  const normalized = normalizeAdultSettings(settings);
  if (!store) return normalized;
  try {
    await store.setItem(ADULT_SETTINGS_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage write failures
  }
  return normalized;
}

export function isValidAdultPolicy(raw: unknown): raw is AdultPolicyStatus {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Partial<AdultPolicyStatus>;
  return (
    typeof obj.globalEnabled === "boolean" &&
    typeof obj.effectiveAllowed === "boolean" &&
    Array.isArray(obj.providers) &&
    Array.isArray(obj.allowedProviderIds)
  );
}

export async function loadCachedAdultPolicy(
  store: KeyValueStore | null = getDefaultAsyncStore()
): Promise<AdultPolicyStatus | null> {
  if (!store) return null;
  try {
    const raw = await store.getItem(ADULT_POLICY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isValidAdultPolicy(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveCachedAdultPolicy(
  policy: AdultPolicyStatus | null,
  store: KeyValueStore | null = getDefaultAsyncStore()
): Promise<void> {
  if (!store) return;
  try {
    if (!policy) {
      await store.removeItem(ADULT_POLICY_KEY);
    } else {
      await store.setItem(ADULT_POLICY_KEY, JSON.stringify(policy));
    }
  } catch {
    // ignore storage write failures
  }
}
