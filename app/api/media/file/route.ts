import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import { Readable } from "node:stream";
import { getUserSession, isPathAuthorized } from "@/lib/auth-utils";
import { isAvMimeType, resolveByteRange } from "@/lib/byte-range";
import { getMediaMimeType } from "@/lib/media-mime";
import { isDisconnectErrno, resolveServerPath } from "@/lib/server-utils";
import {
  bridgeOpenFileResponse,
  bridgeStat,
  shouldUseHostBridgeForPath,
} from "@/lib/host-bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function openFileWebStream(
  resolvedPath: string,
  start: number,
  end: number,
  signal: AbortSignal
): ReadableStream<Uint8Array> {
  const fileStream = fs.createReadStream(resolvedPath, {
    start,
    end,
    highWaterMark: 64 * 1024,
  });

  const onAbort = () => {
    fileStream.destroy();
  };

  if (signal.aborted) {
    fileStream.destroy();
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
    fileStream.once("close", () => {
      signal.removeEventListener("abort", onAbort);
    });
  }

  return Readable.toWeb(fileStream) as ReadableStream<Uint8Array>;
}

type FileMeta = {
  source: "bridge" | "local";
  rawPath: string;
  resolvedPath: string;
  fileSize: number;
  contentType: string;
};

async function authorizeFile(request: NextRequest): Promise<FileMeta | NextResponse> {
  const session = await getUserSession(request);
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const filePathParam = request.nextUrl.searchParams.get("path");
  if (!filePathParam) {
    return NextResponse.json({ error: "Missing file path parameter" }, { status: 400 });
  }

  const isAdmin = (session.user as { role?: string }).role === "admin";
  const authorized = await isPathAuthorized(filePathParam, session.user.id, isAdmin);
  if (!authorized) {
    return NextResponse.json({ error: "Access denied to this file" }, { status: 403 });
  }

  let bridgeUnreachable = false;
  if (shouldUseHostBridgeForPath(filePathParam)) {
    const st = await bridgeStat(filePathParam, 4000);
    if (st.reachable) {
      if (st.offline) {
        return NextResponse.json(
          {
            error: st.error || "External drive is temporarily disconnected. It will recover once reconnected.",
            offline: true,
          },
          { status: 503, headers: { "Retry-After": "3" } }
        );
      }
      if (!st.exists) {
        return NextResponse.json({ error: "File not found" }, { status: 404 });
      }
      if (st.isDirectory) {
        return NextResponse.json({ error: "Specified path is a directory" }, { status: 400 });
      }
      const targetName = st.resolvedPath || filePathParam;
      return {
        source: "bridge",
        rawPath: filePathParam,
        resolvedPath: targetName,
        fileSize: st.size,
        contentType: getMediaMimeType(targetName),
      };
    }
    bridgeUnreachable = true;
  }

  const resolvedPath = resolveServerPath(filePathParam);
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(resolvedPath);
  } catch (err) {
    if (isDisconnectErrno(err) || bridgeUnreachable) {
      return NextResponse.json(
        {
          error: bridgeUnreachable
            ? "Windows Host Drive Bridge is unreachable — run scripts/start-drive-bridge.bat or run.bat."
            : "External drive is temporarily disconnected.",
          offline: true,
        },
        { status: 503, headers: { "Retry-After": "3" } }
      );
    }
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  if (stat.isDirectory()) {
    return NextResponse.json({ error: "Specified path is a directory" }, { status: 400 });
  }

  return {
    source: "local",
    rawPath: filePathParam,
    resolvedPath,
    fileSize: stat.size,
    contentType: getMediaMimeType(resolvedPath),
  };
}

function fileHeaders(
  meta: FileMeta,
  resolved: { start: number; end: number; status: 200 | 206; contentLength: number }
): HeadersInit {
  const headers: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Content-Length": resolved.contentLength.toString(),
    "Content-Type": meta.contentType,
    "Cache-Control": "public, max-age=86400, immutable",
  };
  if (resolved.status === 206) {
    headers["Content-Range"] = `bytes ${resolved.start}-${resolved.end}/${meta.fileSize}`;
  }
  return headers;
}

async function handleMediaFileRequest(request: NextRequest, isHead: boolean): Promise<NextResponse> {
  const meta = await authorizeFile(request);
  if (meta instanceof NextResponse) return meta;

  try {
    const isFull =
      request.nextUrl.searchParams.get("full") === "1" ||
      request.headers.get("x-full-file") === "1";

    const resolved = resolveByteRange(request.headers.get("range"), meta.fileSize, {
      forcePartialForFull: !isFull && isAvMimeType(meta.contentType) && meta.fileSize > 0,
      bypassMaxChunk: isFull,
    });
    if (!resolved.ok) {
      return new NextResponse(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${meta.fileSize}` },
      });
    }

    const { start, end, status, contentLength } = resolved.range;
    if (isHead || contentLength === 0) {
      return new NextResponse(null, {
        status,
        headers: fileHeaders(meta, resolved.range),
      });
    }

    if (meta.source === "bridge") {
      const bridged = await bridgeOpenFileResponse(
        meta.rawPath,
        "GET",
        `bytes=${start}-${end}`,
        request.signal
      );
      if (!bridged.reachable || !bridged.response) {
        return NextResponse.json(
          { error: "Host drive bridge disconnected", offline: true },
          { status: 503, headers: { "Retry-After": "3" } }
        );
      }
      if (bridged.response.status === 503) {
        return NextResponse.json(
          { error: "External drive is temporarily disconnected.", offline: true },
          { status: 503, headers: { "Retry-After": "3" } }
        );
      }
      if (!bridged.response.ok || !bridged.response.body) {
        return NextResponse.json(
          { error: "File not found" },
          { status: bridged.response.status === 404 ? 404 : 502 }
        );
      }
      return new NextResponse(bridged.response.body, {
        status,
        headers: fileHeaders(meta, resolved.range),
      });
    }

    const stream = openFileWebStream(meta.resolvedPath, start, end, request.signal);
    return new NextResponse(stream as BodyInit, {
      status,
      headers: fileHeaders(meta, resolved.range),
    });
  } catch (err) {
    if (isDisconnectErrno(err)) {
      return NextResponse.json(
        { error: "External drive disconnected while streaming.", offline: true },
        { status: 503, headers: { "Retry-After": "3" } }
      );
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function HEAD(request: NextRequest) {
  return handleMediaFileRequest(request, true);
}

export async function GET(request: NextRequest) {
  return handleMediaFileRequest(request, false);
}
