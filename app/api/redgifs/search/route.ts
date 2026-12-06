import { NextRequest, NextResponse } from "next/server";
import { requireAdultProviderAccess } from "@/lib/adult-control";
import { searchRedgifs } from "@/lib/redgifs-client";
import { attachUserFlagsToRedgifsItems } from "@/lib/redgifs-mapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/redgifs/search?q=...&mode=gifs|creator|creators|niche|niches|suggest&order=trending&page=1&limit=30
export async function GET(request: NextRequest) {
  const guard = await requireAdultProviderAccess(request, "redgifs");
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q") || "";
  const mode = (searchParams.get("mode") || "gifs").toLowerCase();
  const order = (searchParams.get("order") || "trending").toLowerCase();
  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(searchParams.get("limit") || "30", 10) || 30));
  const userToken = request.headers.get("x-redgifs-token");
  const userAgent = request.headers.get("x-redgifs-user-agent");

  try {
    const res = await searchRedgifs({
      q,
      mode,
      order,
      page,
      count: limit,
      userToken,
      userAgent,
    });

    const videos = await attachUserFlagsToRedgifsItems(guard.userId, res.items || []);

    return NextResponse.json({
      videos,
      total: res.total || videos.length,
      page: res.page || page,
      pages: res.pages || 1,
      hasMore: (res.page || page) < (res.pages || 1),
      suggestions: res.suggestions || [],
      niches: res.niches || [],
      creators: res.creators || [],
      creator: res.creator || null,
      authMode: res.authMode || (userToken ? "account" : "guest"),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to search RedGifs";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
