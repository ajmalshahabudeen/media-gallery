import { NextRequest, NextResponse } from "next/server";
import { getUserSession } from "@/lib/auth-utils";
import { getEffectiveAdultStatusForUser } from "@/lib/adult-control";

/**
 * GET /api/adult/status
 * Returns effective adult control permissions for the signed-in user.
 */
export async function GET(request: NextRequest) {
  const session = await getUserSession(request);
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const status = await getEffectiveAdultStatusForUser(session.user.id);
    return NextResponse.json(status);
  } catch {
    return NextResponse.json({ error: "Failed to resolve adult policy" }, { status: 500 });
  }
}
