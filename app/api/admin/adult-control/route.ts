import { NextRequest, NextResponse } from "next/server";
import { getUserSession } from "@/lib/auth-utils";
import {
  getAdminAdultControlPayload,
  getAdultControlConfig,
  updateAdultControlConfig,
} from "@/lib/adult-control";

async function checkAdmin(request: NextRequest) {
  const session = await getUserSession(request);
  if (!session?.user) {
    return { ok: false as const, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if ((session.user as { role?: string | null }).role !== "admin") {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Forbidden: Admin access required" }, { status: 403 }),
    };
  }
  return { ok: true as const, user: session.user };
}

export async function GET(request: NextRequest) {
  const authCheck = await checkAdmin(request);
  if (!authCheck.ok) return authCheck.response;

  try {
    const config = await getAdultControlConfig();
    return NextResponse.json(getAdminAdultControlPayload(config));
  } catch {
    return NextResponse.json({ error: "Failed to load adult control settings" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const authCheck = await checkAdmin(request);
  if (!authCheck.ok) return authCheck.response;

  try {
    const body = await request.json();
    const adultFeaturesEnabled =
      typeof body?.adultFeaturesEnabled === "boolean"
        ? body.adultFeaturesEnabled
        : undefined;
    const providers =
      body?.providers && typeof body.providers === "object" ? body.providers : undefined;

    if (adultFeaturesEnabled === undefined && providers === undefined) {
      return NextResponse.json({ error: "No adult control updates provided" }, { status: 400 });
    }

    const updated = await updateAdultControlConfig({
      adultFeaturesEnabled,
      providers,
      updatedByUserId: authCheck.user.id,
      updatedByEmail: authCheck.user.email,
    });

    return NextResponse.json(getAdminAdultControlPayload(updated));
  } catch {
    return NextResponse.json({ error: "Failed to update adult control settings" }, { status: 500 });
  }
}

export const PUT = PATCH;
