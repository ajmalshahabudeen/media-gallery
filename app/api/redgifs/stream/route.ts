import { NextRequest, NextResponse } from "next/server";
import { requireAdultProviderAccess } from "@/lib/adult-control";
import { isAllowedRedgifsMediaUrl } from "@/lib/adult-policy-shared";
import { proxyRedgifsStream } from "@/lib/redgifs-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildUpstreamResponseHeaders(upstream: Response): HeadersInit {
  const headers: Record<string, string> = {
    "Cache-Control": upstream.headers.get("cache-control") || "public, max-age=3600",
    "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
  };
  const copyKeys = ["content-type", "content-length", "content-range"];
  for (const key of copyKeys) {
    const val = upstream.headers.get(key);
    if (val) headers[key] = val;
  }
  return headers;
}

async function handleStream(request: NextRequest, method: "GET" | "HEAD") {
  const guard = await requireAdultProviderAccess(request, "redgifs");
  if (!guard.ok) return guard.response;

  const targetUrl = request.nextUrl.searchParams.get("url")?.trim() || "";
  if (!targetUrl || !isAllowedRedgifsMediaUrl(targetUrl)) {
    return NextResponse.json({ error: "Invalid RedGifs media URL" }, { status: 400 });
  }

  const isFull =
    request.nextUrl.searchParams.get("full") === "1" ||
    request.headers.get("x-full-file") === "1";
  const rangeHeader = isFull ? null : request.headers.get("range");
  const userToken = request.headers.get("x-redgifs-token");

  try {
    const upstream = await proxyRedgifsStream({
      url: targetUrl,
      method,
      rangeHeader,
      userToken,
      signal: request.signal,
    });

    if (upstream.status >= 400) {
      return NextResponse.json(
        { error: `RedGifs stream returned ${upstream.status}` },
        { status: upstream.status }
      );
    }

    const headers = buildUpstreamResponseHeaders(upstream);
    if (method === "HEAD") {
      return new NextResponse(null, { status: upstream.status, headers });
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    if (request.signal.aborted) {
      return new NextResponse(null, { status: 499 });
    }
    const msg = err instanceof Error ? err.message : "Stream proxy failed";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

export async function HEAD(request: NextRequest) {
  return handleStream(request, "HEAD");
}

export async function GET(request: NextRequest) {
  return handleStream(request, "GET");
}
