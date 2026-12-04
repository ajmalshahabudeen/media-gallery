import { prisma } from "@/lib/prisma";
import type { RedgifsItemDTO } from "@/lib/redgifs-client";

export interface MappedRedgifsReel {
  id: string;
  name: string;
  path: string;
  folder: string;
  size: number;
  extension: string;
  type: "video";
  mimeType: string;
  modifiedAt: string;
  source: "redgifs";
  provider: "redgifs";
  isAdult: true;
  remoteUrl: string;
  thumbnailUrl: string;
  metadataJson: string;
  isFavorite: boolean;
  isSaved: boolean;
  savedFolderIds: string[];
}

export function buildRedgifsPath(id: string): string {
  return `redgifs://gif/${id}`;
}

export async function attachUserFlagsToRedgifsItems(
  userId: string,
  items: RedgifsItemDTO[]
): Promise<MappedRedgifsReel[]> {
  if (items.length === 0) return [];

  const paths = items.map((item) => buildRedgifsPath(item.id));
  const [favorites, savedItems] = await Promise.all([
    prisma.favoriteMedia.findMany({
      where: { userId, path: { in: paths } },
      select: { path: true },
    }),
    prisma.savedMedia.findMany({
      where: { userId, path: { in: paths } },
      select: {
        path: true,
        folders: { select: { saveFolderId: true } },
      },
    }),
  ]);

  const favSet = new Set(favorites.map((f) => f.path));
  const savedMap = new Map<string, string[]>(
    savedItems.map((s) => [s.path, s.folders.map((f) => f.saveFolderId)])
  );

  return items
    .map((item) => {
      const remoteUrl = item.urls.hd || item.urls.sd || "";
      if (!remoteUrl) return null;
      const itemPath = buildRedgifsPath(item.id);
      const savedFolderIds = savedMap.get(itemPath) || [];
      const tagPreview = item.tags.slice(0, 3).map((t) => `#${t}`).join(" ");
      const displayFolder = item.username
        ? `@${item.username}${tagPreview ? ` · ${tagPreview}` : ""}`
        : tagPreview || "RedGifs";

      return {
        id: item.id,
        name: item.username ? `@${item.username} — ${item.id}` : `RedGifs ${item.id}`,
        path: itemPath,
        folder: displayFolder,
        size: 0,
        extension: "mp4",
        type: "video" as const,
        mimeType: "video/mp4",
        modifiedAt: item.createdAt || new Date().toISOString(),
        source: "redgifs" as const,
        provider: "redgifs" as const,
        isAdult: true as const,
        remoteUrl,
        thumbnailUrl: item.urls.poster || item.urls.thumbnail || "",
        metadataJson: JSON.stringify({
          username: item.username,
          verified: item.verified,
          likes: item.likes,
          views: item.views,
          duration: item.duration,
          hasAudio: item.hasAudio,
          tags: item.tags,
          webUrl: item.urls.webUrl,
          sdUrl: item.urls.sd,
          hdUrl: item.urls.hd,
        }),
        isFavorite: favSet.has(itemPath),
        isSaved: savedFolderIds.length > 0,
        savedFolderIds,
      };
    })
    .filter((entry): entry is MappedRedgifsReel => entry !== null);
}
