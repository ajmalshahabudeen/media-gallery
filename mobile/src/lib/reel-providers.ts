export type ReelProviderId = "local" | "redgifs" | (string & {});

export interface AdultProviderPolicy {
  id: string;
  label: string;
  description?: string;
  supportsAccountLogin?: boolean;
  enabled: boolean;
}

export interface AdultPolicyStatus {
  globalEnabled: boolean;
  userOverride: "inherit" | "allowed" | "blocked" | string;
  effectiveAllowed: boolean;
  providers: AdultProviderPolicy[];
  allowedProviderIds: string[];
}

export interface ReelProviderSpec {
  id: ReelProviderId;
  label: string;
  subtitle: string;
  isAdult: boolean;
  /** Matches `AdultProviderPolicy.id` when `isAdult === true`. */
  providerId?: string;
  iconKey: "clapperboard" | "flame" | "sparkles";
  accentColor: string;
}

/**
 * Scalable registry of Reel feed providers shown when long-pressing the Reels
 * tab icon. Future RedGifs-like sources simply append an entry here.
 */
export const REEL_PROVIDERS_REGISTRY: readonly ReelProviderSpec[] = [
  {
    id: "local",
    label: "Reels",
    subtitle: "Your media library videos",
    isAdult: false,
    iconKey: "clapperboard",
    accentColor: "#fafafa",
  },
  {
    id: "redgifs",
    label: "RedGifs",
    subtitle: "Adult short-form video feed",
    isAdult: true,
    providerId: "redgifs",
    iconKey: "flame",
    accentColor: "#f43f5e",
  },
] as const;

export interface ProviderAccessInput {
  adultPolicy: AdultPolicyStatus | null;
  adultContentEnabled: boolean;
  enabledAdultProviders: Record<string, boolean>;
}

export function isAdultProviderEnabled(
  providerId: string | undefined | null,
  input: ProviderAccessInput
): boolean {
  if (!providerId) return false;
  if (!input.adultPolicy?.effectiveAllowed) return false;
  if (!input.adultContentEnabled) return false;

  const adminAllowsProvider =
    input.adultPolicy.allowedProviderIds?.includes(providerId) ||
    input.adultPolicy.providers?.some((p) => p.id === providerId && p.enabled);
  if (!adminAllowsProvider) return false;

  return !!input.enabledAdultProviders[providerId];
}

export function getVisibleReelProviders(input: ProviderAccessInput): ReelProviderSpec[] {
  return REEL_PROVIDERS_REGISTRY.filter((spec) => {
    if (!spec.isAdult) return true;
    return isAdultProviderEnabled(spec.providerId || spec.id, input);
  });
}

export function resolveSourceAfterPolicyChange(
  current: ReelProviderId,
  input: ProviderAccessInput
): ReelProviderId {
  if (current === "local") return "local";
  const visible = getVisibleReelProviders(input);
  return visible.some((p) => p.id === current) ? current : "local";
}

export function filterVisibleMediaByAdultPolicy<
  T extends { isAdult?: boolean; source?: string; provider?: string | null }
>(items: T[], input: ProviderAccessInput): T[] {
  return items.filter((item) => {
    const isAdult = !!item.isAdult || (!!item.source && item.source !== "local");
    if (!isAdult) return true;
    const providerId = item.provider || (item.source !== "local" ? item.source : undefined);
    return isAdultProviderEnabled(providerId, input);
  });
}
