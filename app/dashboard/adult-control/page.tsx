"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { authClient } from "@/auth-client";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ShieldAlert,
  ShieldCheck,
  Flame,
  Lock,
  Users,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";

interface ProviderItem {
  id: string;
  label: string;
  description: string;
  supportsAccountLogin: boolean;
  enabled: boolean;
}

interface AdultControlResponse {
  adultFeaturesEnabled: boolean;
  providers: ProviderItem[];
  updatedAt?: string;
}

export default function AdultControlPage() {
  const { data: session, isPending } = authClient.useSession();
  const isAdmin = (session?.user as { role?: string } | undefined)?.role === "admin";

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [config, setConfig] = useState<AdultControlResponse>({
    adultFeaturesEnabled: false,
    providers: [],
  });

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/adult-control");
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load adult control settings");
      }
      setConfig(data as AdultControlResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    fetch("/api/admin/adult-control")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed to load adult control settings");
        }
        return data as AdultControlResponse;
      })
      .then((data) => {
        if (!cancelled) {
          setConfig(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load settings");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const updatePolicy = async (payload: {
    adultFeaturesEnabled?: boolean;
    providers?: Record<string, { enabled: boolean }>;
  }) => {
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/admin/adult-control", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update policy");
      }
      setConfig(data as AdultControlResponse);
      setStatusMessage("Adult control policy saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update policy");
    } finally {
      setSaving(false);
    }
  };

  if (!isPending && !isAdmin) {
    return (
      <div className="max-w-3xl mx-auto w-full">
        <Alert className="border-destructive/50 bg-destructive/10 text-destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>
            Administrator access is required to manage Adult Control policies.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-primary/10 p-3 text-primary">
            <ShieldAlert className="size-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Adult Control</h1>
            <p className="text-xs text-muted-foreground">
              Strict server-enforced controls governing adult-only features and providers for mobile users.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadConfig()}
            disabled={loading || saving}
            className="gap-1.5"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            render={
              <Link href="/dashboard/users" className="flex items-center gap-1.5">
                <Users className="size-3.5" />
                <span>User Overrides</span>
              </Link>
            }
          />
        </div>
      </div>

      {error && (
        <Alert className="border-destructive/50 bg-destructive/10 text-destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {statusMessage && (
        <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
          <ShieldCheck className="size-4" />
          <AlertDescription>{statusMessage}</AlertDescription>
        </Alert>
      )}

      {/* Section 1: Master Adult-Only Feature Toggle */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Lock className="size-4 text-primary" />
              <CardTitle className="text-base">Adult-Only Features</CardTitle>
              <Badge variant={config.adultFeaturesEnabled ? "default" : "secondary"}>
                {config.adultFeaturesEnabled ? "Enabled" : "Disabled"}
              </Badge>
            </div>
            <CardDescription>
              Master server kill-switch. When disabled, the Mobile app hides Adult Settings completely and all adult API endpoints return HTTP 403.
            </CardDescription>
          </div>

          <Switch
            checked={config.adultFeaturesEnabled}
            disabled={loading || saving}
            onCheckedChange={(checked) =>
              void updatePolicy({ adultFeaturesEnabled: checked })
            }
          />
        </CardHeader>

        <CardContent className="text-xs text-muted-foreground">
          {config.adultFeaturesEnabled
            ? "Users who are not blocked in User Management will see the Adult Content toggle in Mobile Settings and can individually enable allowed providers."
            : "Strict lockdown active: no user can view Adult Content settings, log into providers, or access adult favorites/saved items."}
        </CardContent>
      </Card>

      {/* Section 2: Scalable Adult Providers */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Flame className="size-4 text-primary" />
            <CardTitle className="text-base">Adult Content Providers</CardTitle>
          </div>
          <CardDescription>
            Enable or disable individual adult providers. Users only gain access when both Adult-Only Features and the provider toggle are turned on.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-3">
          {config.providers.length === 0 && !loading ? (
            <p className="text-xs text-muted-foreground">No adult providers registered.</p>
          ) : (
            config.providers.map((provider) => (
              <div
                key={provider.id}
                className="flex items-center justify-between gap-4 rounded-lg border p-3.5 bg-muted/20"
              >
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm">{provider.label}</span>
                    <Badge variant={provider.enabled ? "default" : "outline"} className="text-[10px]">
                      {provider.enabled ? "Allowed" : "Off"}
                    </Badge>
                    {!config.adultFeaturesEnabled && (
                      <Badge variant="secondary" className="text-[10px]">
                        Gated by Master Toggle
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">{provider.description}</span>
                </div>

                <Switch
                  checked={provider.enabled}
                  disabled={loading || saving}
                  onCheckedChange={(checked) =>
                    void updatePolicy({
                      providers: {
                        [provider.id]: { enabled: checked },
                      },
                    })
                  }
                />
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
