/**
 * Scalable registry of adult-only media providers.
 * Adding future RedGifs-like providers only requires registering an entry here
 * (plus a matching provider adapter in the backend/mobile registry).
 */
export interface AdultProviderDefinition {
  id: string;
  label: string;
  description: string;
  supportsAccountLogin: boolean;
  defaultEnabled: boolean;
}

export const ADULT_PROVIDERS_REGISTRY: readonly AdultProviderDefinition[] = [
  {
    id: "redgifs",
    label: "RedGifs",
    description: "Short-form adult GIF/video feeds powered by scrazzz/redgifs API v2.",
    supportsAccountLogin: true,
    defaultEnabled: false,
  },
] as const;

export type AdultUserOverride = "inherit" | "allowed" | "blocked";

export type ProviderToggleMap = Record<string, { enabled: boolean }>;

export interface AdultProviderStatus {
  id: string;
  label: string;
  description: string;
  supportsAccountLogin: boolean;
  enabled: boolean;
}

export interface EffectiveAdultStatus {
  globalEnabled: boolean;
  userOverride: AdultUserOverride;
  effectiveAllowed: boolean;
  providers: AdultProviderStatus[];
  allowedProviderIds: string[];
}

export function normalizeUserOverride(value?: string | null): AdultUserOverride {
  if (value === "allowed" || value === "blocked") return value;
  return "inherit";
}

export function parseProvidersJson(raw?: string | null): ProviderToggleMap {
  const result: ProviderToggleMap = {};
  for (const def of ADULT_PROVIDERS_REGISTRY) {
    result[def.id] = { enabled: def.defaultEnabled };
  }

  if (!raw) return result;
  try {
    const parsed = JSON.parse(raw) as Record<string, { enabled?: unknown }>;
    if (parsed && typeof parsed === "object") {
      for (const def of ADULT_PROVIDERS_REGISTRY) {
        if (parsed[def.id] && typeof parsed[def.id].enabled === "boolean") {
          result[def.id] = { enabled: Boolean(parsed[def.id].enabled) };
        }
      }
    }
  } catch {
    // Fall back to safe defaults on malformed JSON
  }
  return result;
}

export function sanitizeProvidersUpdate(
  existing: ProviderToggleMap,
  updates?: Record<string, { enabled?: boolean } | boolean> | null
): ProviderToggleMap {
  const next: ProviderToggleMap = { ...existing };
  if (!updates || typeof updates !== "object") return next;

  for (const def of ADULT_PROVIDERS_REGISTRY) {
    const val = updates[def.id];
    if (typeof val === "boolean") {
      next[def.id] = { enabled: val };
    } else if (val && typeof val === "object" && typeof val.enabled === "boolean") {
      next[def.id] = { enabled: val.enabled };
    }
  }
  return next;
}

/**
 * Computes effective adult access for a given user:
 * - Global master toggle OFF strictly disables adult features for everyone.
 * - User override "blocked" strictly denies adult features even when global is ON.
 * - Otherwise ("inherit" or "allowed"), user gets access to enabled providers.
 */
export function resolveEffectiveAdultStatus(input: {
  globalEnabled: boolean;
  providers: ProviderToggleMap;
  userOverride?: string | null;
}): EffectiveAdultStatus {
  const userOverride = normalizeUserOverride(input.userOverride);
  const effectiveAllowed = input.globalEnabled && userOverride !== "blocked";

  const providers: AdultProviderStatus[] = ADULT_PROVIDERS_REGISTRY.map((def) => {
    const enabledInAdmin = !!input.providers[def.id]?.enabled;
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      supportsAccountLogin: def.supportsAccountLogin,
      enabled: effectiveAllowed && enabledInAdmin,
    };
  });

  const allowedProviderIds = providers.filter((p) => p.enabled).map((p) => p.id);

  return {
    globalEnabled: input.globalEnabled,
    userOverride,
    effectiveAllowed,
    providers,
    allowedProviderIds,
  };
}

/**
 * Allowlist check for upstream RedGifs CDN/API URLs before proxying streams/thumbs
 * to prevent open SSRF via the stream proxy endpoint.
 */
export function isAllowedRedgifsMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "redgifs.com" || host.endsWith(".redgifs.com");
  } catch {
    return false;
  }
}
