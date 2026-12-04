import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCache, setCache, clearCache } from "@/lib/redis";
import { getUserSession } from "@/lib/auth-utils";
import { logger } from "@/lib/logger";
import {
  ADULT_PROVIDERS_REGISTRY,
  parseProvidersJson,
  resolveEffectiveAdultStatus,
  sanitizeProvidersUpdate,
  type EffectiveAdultStatus,
  type ProviderToggleMap,
} from "@/lib/adult-policy-shared";

export const ADULT_CONFIG_CACHE_KEY = "adult_control_config_v1";

export interface StoredAdultControlConfig {
  id: string;
  adultFeaturesEnabled: boolean;
  providers: ProviderToggleMap;
  updatedAt: string;
  updatedByUserId: string | null;
}

/**
 * Loads global adult control policy from Redis or SQLite (creating the locked-down
 * default row on first access so strict default-OFF holds).
 */
export async function getAdultControlConfig(): Promise<StoredAdultControlConfig> {
  const cached = await getCache<StoredAdultControlConfig>(ADULT_CONFIG_CACHE_KEY);
  if (cached && typeof cached.adultFeaturesEnabled === "boolean" && cached.providers) {
    return {
      ...cached,
      providers: parseProvidersJson(JSON.stringify(cached.providers)),
    };
  }

  const row = await prisma.adultControlConfig.upsert({
    where: { id: "global" },
    update: {},
    create: {
      id: "global",
      adultFeaturesEnabled: false,
      providersJson: JSON.stringify(parseProvidersJson(null)),
    },
  });

  const config: StoredAdultControlConfig = {
    id: row.id,
    adultFeaturesEnabled: row.adultFeaturesEnabled,
    providers: parseProvidersJson(row.providersJson),
    updatedAt: row.updatedAt.toISOString(),
    updatedByUserId: row.updatedByUserId,
  };

  await setCache(ADULT_CONFIG_CACHE_KEY, config, 120);
  return config;
}

export async function updateAdultControlConfig(input: {
  adultFeaturesEnabled?: boolean;
  providers?: Record<string, { enabled?: boolean } | boolean>;
  updatedByUserId: string;
  updatedByEmail?: string | null;
}): Promise<StoredAdultControlConfig> {
  const current = await getAdultControlConfig();
  const nextMaster =
    typeof input.adultFeaturesEnabled === "boolean"
      ? input.adultFeaturesEnabled
      : current.adultFeaturesEnabled;
  const nextProviders = sanitizeProvidersUpdate(current.providers, input.providers);

  const row = await prisma.adultControlConfig.upsert({
    where: { id: "global" },
    update: {
      adultFeaturesEnabled: nextMaster,
      providersJson: JSON.stringify(nextProviders),
      updatedByUserId: input.updatedByUserId,
    },
    create: {
      id: "global",
      adultFeaturesEnabled: nextMaster,
      providersJson: JSON.stringify(nextProviders),
      updatedByUserId: input.updatedByUserId,
    },
  });

  await clearCache(ADULT_CONFIG_CACHE_KEY);

  const updated: StoredAdultControlConfig = {
    id: row.id,
    adultFeaturesEnabled: row.adultFeaturesEnabled,
    providers: parseProvidersJson(row.providersJson),
    updatedAt: row.updatedAt.toISOString(),
    updatedByUserId: row.updatedByUserId,
  };

  await logger.info(
    "ADULT_CONTROL_UPDATED",
    `Admin updated adult control (master=${updated.adultFeaturesEnabled}, providers=${JSON.stringify(updated.providers)})`,
    {
      userId: input.updatedByUserId,
      userEmail: input.updatedByEmail,
      metadata: {
        adultFeaturesEnabled: updated.adultFeaturesEnabled,
        providers: updated.providers,
      },
    }
  );

  return updated;
}

/**
 * Resolves the effective adult permissions for a user by combining the global
 * AdultControlConfig with their per-user `adultAccess` override.
 */
export async function getEffectiveAdultStatusForUser(
  userId: string
): Promise<EffectiveAdultStatus> {
  const [config, user] = await Promise.all([
    getAdultControlConfig(),
    prisma.user.findUnique({
      where: { id: userId },
      select: { adultAccess: true },
    }),
  ]);

  return resolveEffectiveAdultStatus({
    globalEnabled: config.adultFeaturesEnabled,
    providers: config.providers,
    userOverride: user?.adultAccess,
  });
}

export function getAdminAdultControlPayload(config: StoredAdultControlConfig) {
  return {
    adultFeaturesEnabled: config.adultFeaturesEnabled,
    providers: ADULT_PROVIDERS_REGISTRY.map((def) => ({
      id: def.id,
      label: def.label,
      description: def.description,
      supportsAccountLogin: def.supportsAccountLogin,
      enabled: !!config.providers[def.id]?.enabled,
    })),
    updatedAt: config.updatedAt,
  };
}

/**
 * Strict route guard for adult provider endpoints (`/api/redgifs/*` and adult writes).
 * Enforces authenticated session + global toggle + provider toggle + per-user override.
 */
export async function requireAdultProviderAccess(
  request: NextRequest,
  providerId: string
): Promise<
  | { ok: true; userId: string; userEmail: string | null; status: EffectiveAdultStatus }
  | { ok: false; response: NextResponse }
> {
  const session = await getUserSession(request);
  if (!session?.user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const status = await getEffectiveAdultStatusForUser(session.user.id);
  if (!status.effectiveAllowed || !status.allowedProviderIds.includes(providerId)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Adult content or provider is disabled by administrator" },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    userId: session.user.id,
    userEmail: session.user.email ?? null,
    status,
  };
}

/**
 * Resolves which adult providers are allowed to appear in Favorites/Saved lists
 * for this request. Strictly returns [] unless the client opts in AND Admin
 * policy permits the user + provider.
 */
export async function resolveAllowedAdultProvidersForRequest(
  request: NextRequest,
  userId: string
): Promise<string[]> {
  const includeAdult =
    request.nextUrl.searchParams.get("includeAdult") === "1" ||
    request.headers.get("x-include-adult") === "1";
  if (!includeAdult) return [];

  const status = await getEffectiveAdultStatusForUser(userId);
  return status.effectiveAllowed ? status.allowedProviderIds : [];
}
