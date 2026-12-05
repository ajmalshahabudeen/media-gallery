import { NextRequest, NextResponse } from "next/server";
import { requireAdultProviderAccess } from "@/lib/adult-control";
import { fetchRedgifsFeed } from "@/lib/redgifs-client";
import { attachUserFlagsToRedgifsItems } from "@/lib/redgifs-mapper";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/redgifs/feed?mode=trending|top7|top28|latest|favorites&page=1&limit=30
export async function GET(request: NextRequest) {
  const guard = await requireAdultProviderAccess(request, "redgifs");
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const mode = (searchParams.get("mode") || "trending").toLowerCase();
  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(searchParams.get("limit") || "30", 10) || 30));
  const userToken = request.headers.get("x-redgifs-token");
  const userAgent = request.headers.get("x-redgifs-user-agent");

  try {
    if (mode === "favorites") {
      const [favorites, savedItems] = await Promise.all([
        prisma.favoriteMedia.findMany({
          where: {
            userId: guard.userId,
            isAdult: true,
            provider: "redgifs",
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.savedMedia.findMany({
          where: {
            userId: guard.userId,
            isAdult: true,
            provider: "redgifs",
          },
          select: {
            path: true,
            folders: { select: { saveFolderId: true } },
          },
        }),
      ]);

      const savedMap = new Map<string, string[]>(
        savedItems.map((s) => [s.path, s.folders.map((f) => f.saveFolderId)])
      );

      const videos = favorites
        .filter((f) => !!f.remoteUrl)
        .map((f) => {
          const savedFolderIds = savedMap.get(f.path) || [];
          return {
            id: f.id,
            name: f.name,
            path: f.path,
            folder: f.folder || "RedGifs",
            size: f.size,
            extension: f.extension || "mp4",
            type: "video" as const,
            mimeType: "video/mp4",
            modifiedAt: f.modifiedAt.toISOString(),
            source: "redgifs" as const,
            provider: "redgifs" as const,
            isAdult: true,
            remoteUrl: f.remoteUrl!,
            thumbnailUrl: f.thumbnailUrl || "",
            metadataJson: f.metadataJson || undefined,
            isFavorite: true,
            isSaved: savedFolderIds.length > 0,
            savedFolderIds,
          };
        });

      const offset = (page - 1) * limit;
      const paged = videos.slice(offset, offset + limit);
      return NextResponse.json({
        videos: paged,
        total: videos.length,
        page,
        pages: Math.max(1, Math.ceil(videos.length / limit)),
        hasMore: offset + limit < videos.length,
        mode: "favorites",
        authMode: userToken ? "account" : "guest",
      });
    }

    const res = await fetchRedgifsFeed({ mode, page, count: limit, userToken, userAgent });
    const videos = await attachUserFlagsToRedgifsItems(guard.userId, res.items || []);

    return NextResponse.json({
      videos,
      total: res.total || videos.length,
      page: res.page || page,
      pages: res.pages || 1,
      hasMore: (res.page || page) < (res.pages || 1),
      mode,
      authMode: res.authMode || (userToken ? "account" : "guest"),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load RedGifs feed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
