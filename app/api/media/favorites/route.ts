import { NextRequest, NextResponse } from "next/server";
import { getUserSession } from "@/lib/auth-utils";
import { prisma } from "@/lib/prisma";
import {
  requireAdultProviderAccess,
  resolveAllowedAdultProvidersForRequest,
} from "@/lib/adult-control";

// GET /api/media/favorites - List user's favorite media items
export async function GET(request: NextRequest) {
  const session = await getUserSession(request);

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  try {
    const allowedProviders = await resolveAllowedAdultProvidersForRequest(request, userId);
    const whereClause =
      allowedProviders.length > 0
        ? {
            userId,
            OR: [{ isAdult: false }, { isAdult: true, provider: { in: allowedProviders } }],
          }
        : { userId, isAdult: false };

    const favorites = await prisma.favoriteMedia.findMany({
      where: whereClause,
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ favorites });
  } catch {
    return NextResponse.json({ error: "Failed to fetch favorites" }, { status: 500 });
  }
}

// POST /api/media/favorites - Toggle favorite status for a media item
export async function POST(request: NextRequest) {
  const session = await getUserSession(request);

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  try {
    const body = await request.json();
    const {
      path,
      name,
      folder,
      type,
      extension,
      size,
      modifiedAt,
      source,
      provider,
      isAdult,
      thumbnailUrl,
      remoteUrl,
      metadataJson,
    } = body;

    if (!path) {
      return NextResponse.json({ error: "Missing path parameter" }, { status: 400 });
    }

    const itemIsAdult = !!isAdult || (!!source && source !== "local");
    const resolvedProvider = provider || (source && source !== "local" ? source : null);
    if (itemIsAdult) {
      const guard = await requireAdultProviderAccess(request, resolvedProvider || "redgifs");
      if (!guard.ok) return guard.response;
    }

    const existing = await prisma.favoriteMedia.findUnique({
      where: {
        userId_path: {
          userId,
          path,
        },
      },
    });

    if (existing) {
      // Remove from favorites
      await prisma.favoriteMedia.delete({
        where: { id: existing.id },
      });
      return NextResponse.json({ isFavorite: false });
    } else {
      // Add to favorites
      const created = await prisma.favoriteMedia.create({
        data: {
          userId,
          path,
          name: name || path.split("/").pop() || "Media",
          folder: folder || "",
          type: type || "document",
          extension: extension || "",
          size: typeof size === "number" ? size : 0,
          source: source || "local",
          provider: resolvedProvider,
          isAdult: itemIsAdult,
          thumbnailUrl: thumbnailUrl || null,
          remoteUrl: remoteUrl || null,
          metadataJson: metadataJson || null,
          modifiedAt: modifiedAt ? new Date(modifiedAt) : new Date(),
        },
      });
      return NextResponse.json({ isFavorite: true, favorite: created });
    }
  } catch {
    return NextResponse.json({ error: "Failed to toggle favorite" }, { status: 500 });
  }
}
