import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Dimensions,
  TouchableOpacity,
  ActivityIndicator,
  StatusBar,
  Platform,
  BackHandler,
} from "react-native";
import { useNavigation, useFocusEffect, useRouter, type Href } from "expo-router";
import { ChevronLeft, Clapperboard, Flame, RefreshCw, Search, X } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { apiFetch } from "../../lib/api";
import { applyFolderFilter } from "../../lib/folder-filter";
import type { ReelProviderId } from "../../lib/reel-providers";
import { useMobileStore, type MediaFile } from "../../store/useMobileStore";
import { ReelItem, type ReelItemData } from "./ReelItem";
import { FilePreviewModal } from "./FilePreviewModal";
import { SaveFolderSheet, SaveToastBanner } from "./SaveFolderSheet";
import { RedgifsSearchModal, type RedgifsSearchMode } from "../RedgifsSearchModal";
import { instagramTabBarStyle } from "../tab-bar-style";

type ReelsFilter = "all" | "favorites";
type RedgifsFeedMode = "trending" | "top7" | "favorites";

interface ReelViewToken {
  item: ReelItemData;
  key: string;
  index: number | null | undefined;
  isViewable: boolean;
}

interface ReelsResponse {
  videos: ReelItemData[];
  total: number;
  page?: number;
  pages?: number;
  hasMore: boolean;
  filter?: string;
}

interface ReelsFeedProps {
  source?: ReelProviderId;
  initialVideos?: ReelItemData[];
  initialIndex?: number;
  scopedTitle?: string;
  onCloseScoped?: () => void;
}

const WINDOW = Dimensions.get("window");

export function ReelsFeed({
  source = "local",
  initialVideos,
  initialIndex = 0,
  scopedTitle,
  onCloseScoped,
}: ReelsFeedProps = {}) {
  const isScoped = Array.isArray(initialVideos);
  const isRedgifs = !isScoped && source === "redgifs";
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const {
    serverUrl,
    favorites,
    savedMedia,
    toggleFavorite,
    fetchFavorites,
    fetchSaved,
    quickSaveMedia,
    folderFilterEnabled,
    selectedFolders,
    resetActiveReelSource,
  } = useMobileStore();

  const listRef = useRef<FlatList<ReelItemData>>(null);
  const [filter, setFilter] = useState<ReelsFilter>("all");
  const [redgifsMode, setRedgifsMode] = useState<RedgifsFeedMode>("trending");
  const [redgifsSearchQuery, setRedgifsSearchQuery] = useState("");
  const [redgifsSearchMode, setRedgifsSearchMode] = useState<RedgifsSearchMode>("gifs");
  const [redgifsSearchOpen, setRedgifsSearchOpen] = useState(false);
  const [redgifsPage, setRedgifsPage] = useState(1);
  const [videos, setVideos] = useState<ReelItemData[]>(() => initialVideos || []);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [isLoading, setIsLoading] = useState(!isScoped);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(() => initialVideos?.length || 0);
  const [isMuted, setIsMuted] = useState(true);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<MediaFile | null>(null);
  const [saveSheetFile, setSaveSheetFile] = useState<MediaFile | null>(null);
  const [saveSheetFromToast, setSaveSheetFromToast] = useState(false);
  const [toastFile, setToastFile] = useState<MediaFile | null>(null);
  const [pageHeight, setPageHeight] = useState(WINDOW.height);
  const [isFocused, setIsFocused] = useState(true);

  const lastOffsetY = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const favoritePaths = useRef(new Set<string>());
  const savedFolderMap = useRef(new Map<string, string[]>());
  const loadingMoreLock = useRef(false);
  const filterRef = useRef<ReelsFilter>(filter);
  const redgifsModeRef = useRef<RedgifsFeedMode>(redgifsMode);
  const redgifsPageRef = useRef(1);
  const redgifsSearchRef = useRef({ query: redgifsSearchQuery, mode: redgifsSearchMode });
  const preferredGifIdRef = useRef<string | null>(null);

  const showChrome = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    lastOffsetY.current = 0;
    setChromeVisible(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(() => setIsFocused(true), 40);
      showChrome();
      return () => {
        clearTimeout(timer);
        setIsFocused(false);
      };
    }, [showChrome])
  );

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  useEffect(() => {
    if (isLoading || videos.length === 0 || !!error) {
      showChrome();
    }
  }, [isLoading, videos.length, error, showChrome]);

  useEffect(() => {
    filterRef.current = filter;
  }, [filter]);

  useEffect(() => {
    redgifsModeRef.current = redgifsMode;
  }, [redgifsMode]);

  useEffect(() => {
    redgifsSearchRef.current = { query: redgifsSearchQuery, mode: redgifsSearchMode };
  }, [redgifsSearchQuery, redgifsSearchMode]);

  const setTabBarHidden = useMobileStore((s) => s.setTabBarHidden);

  // Keep the footer tab bar visible on Reels. Only the top filter chrome hides.
  // Changing tabBarStyle here would resize the snap page and hitch the header animation.
  useEffect(() => {
    if (isScoped) return;
    setTabBarHidden(false);
    navigation.setOptions({
      tabBarStyle: instagramTabBarStyle(true, insets.bottom),
    });
  }, [insets.bottom, isScoped, navigation, setTabBarHidden]);

  useEffect(() => {
    void fetchFavorites();
    void fetchSaved();
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [fetchFavorites, fetchSaved]);

  useEffect(() => {
    favoritePaths.current = new Set(
      favorites.filter((f) => f.type === "video").map((f) => f.path)
    );
    setVideos((prev) =>
      prev.map((v) => ({
        ...v,
        isFavorite: favoritePaths.current.has(v.path),
      }))
    );
  }, [favorites]);

  useEffect(() => {
    savedFolderMap.current = new Map(
      savedMedia.map((item) => [item.path, item.folderIds || []])
    );
    setVideos((prev) =>
      prev.map((v) => {
        const folderIds = savedFolderMap.current.get(v.path) || [];
        return {
          ...v,
          isSaved: folderIds.length > 0,
          savedFolderIds: folderIds,
        };
      })
    );
  }, [savedMedia]);

  const loadReels = useCallback(
    async (opts: {
      filter: ReelsFilter;
      offset?: number;
      append?: boolean;
      reshuffle?: boolean;
    }) => {
      const { filter: f, offset = 0, append = false, reshuffle = false } = opts;
      if (append) {
        if (loadingMoreLock.current) return;
        loadingMoreLock.current = true;
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setError(null);
      }

      try {
        const params = new URLSearchParams({
          filter: f,
          limit: "30",
          offset: String(offset),
        });
        if (reshuffle) params.set("reshuffle", "true");
        const folderFilterOn = useMobileStore.getState().folderFilterEnabled;
        const folders = useMobileStore.getState().selectedFolders;
        if (folderFilterOn && folders.length > 0) {
          for (const folder of folders) params.append("folders", folder);
        }

        const res = await apiFetch(`/api/media/reels?${params.toString()}`);
        if (!res.ok) throw new Error("Failed to load reels");
        const data = (await res.json()) as ReelsResponse;

        const mapped = applyFolderFilter(
          (data.videos || []).map((v) => {
            const savedIds = savedFolderMap.current.get(v.path) ?? v.savedFolderIds ?? [];
            return {
              ...v,
              type: "video" as const,
              isFavorite: favoritePaths.current.has(v.path) || !!v.isFavorite,
              isSaved: savedIds.length > 0 || !!v.isSaved,
              savedFolderIds: savedIds,
            };
          }),
          folderFilterOn,
          folders
        );

        setVideos((prev) => (append ? [...prev, ...mapped] : mapped));
        setHasMore(!!data.hasMore);
        setTotal(data.total || mapped.length);
        if (!append) {
          setActiveIndex(0);
          requestAnimationFrame(() => {
            listRef.current?.scrollToOffset({ offset: 0, animated: false });
          });
        }
      } catch {
        if (!append) {
          setError("Could not load reels. Scan your media library first.");
          setVideos([]);
        }
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
        loadingMoreLock.current = false;
      }
    },
    []
  );

  const loadRedgifs = useCallback(
    async (opts: {
      mode: RedgifsFeedMode;
      searchQuery?: string;
      searchMode?: RedgifsSearchMode;
      page?: number;
      append?: boolean;
    }) => {
      const {
        mode: m,
        searchQuery: q = "",
        searchMode: sm = "gifs",
        page = 1,
        append = false,
      } = opts;
      if (append) {
        if (loadingMoreLock.current) return;
        loadingMoreLock.current = true;
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setError(null);
      }

      try {
        const trimmedQ = q.trim();
        const endpoint =
          trimmedQ.length > 0
            ? `/api/redgifs/search?q=${encodeURIComponent(trimmedQ)}&mode=${encodeURIComponent(
                sm
              )}&order=${m === "top7" ? "top7" : "trending"}&page=${page}&limit=30`
            : `/api/redgifs/feed?mode=${encodeURIComponent(m)}&page=${page}&limit=30`;

        const res = await apiFetch(endpoint);
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error || `Failed to load RedGifs (HTTP ${res.status})`);
        }
        const data = (await res.json()) as ReelsResponse;

        const mapped = (data.videos || []).map((v) => {
          const savedIds = savedFolderMap.current.get(v.path) ?? v.savedFolderIds ?? [];
          return {
            ...v,
            type: "video" as const,
            source: "redgifs" as const,
            provider: "redgifs" as const,
            isAdult: true,
            isFavorite: favoritePaths.current.has(v.path) || !!v.isFavorite,
            isSaved: savedIds.length > 0 || !!v.isSaved,
            savedFolderIds: savedIds,
          };
        });

        setVideos((prev) => (append ? [...prev, ...mapped] : mapped));
        setHasMore(!!data.hasMore);
        setTotal(data.total || mapped.length);
        setRedgifsPage(page);
        redgifsPageRef.current = page;
        if (!append) {
          const targetGifId = preferredGifIdRef.current;
          preferredGifIdRef.current = null;
          let targetIdx = 0;
          if (targetGifId) {
            const matchIdx = mapped.findIndex((item) => item.id === targetGifId);
            if (matchIdx >= 0) targetIdx = matchIdx;
          }
          setActiveIndex(targetIdx);
          requestAnimationFrame(() => {
            if (targetIdx > 0) {
              listRef.current?.scrollToIndex({ index: targetIdx, animated: false });
            } else {
              listRef.current?.scrollToOffset({ offset: 0, animated: false });
            }
          });
        }
      } catch (err) {
        if (!append) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load RedGifs feed. Check Adult Settings or server connection."
          );
          setVideos([]);
        }
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
        loadingMoreLock.current = false;
      }
    },
    []
  );

  useEffect(() => {
    if (isScoped) {
      const next = (initialVideos || []).map((v) => {
        const savedIds = savedFolderMap.current.get(v.path) ?? v.savedFolderIds ?? [];
        return {
          ...v,
          type: "video" as const,
          isFavorite: favoritePaths.current.has(v.path) || !!v.isFavorite,
          isSaved: savedIds.length > 0 || !!v.isSaved,
          savedFolderIds: savedIds,
        };
      });
      setVideos(next);
      setTotal(next.length);
      setHasMore(false);
      setIsLoading(false);
      const targetIdx = Math.max(0, Math.min(next.length - 1, initialIndex));
      setActiveIndex(targetIdx);
      if (targetIdx > 0) {
        requestAnimationFrame(() => {
          listRef.current?.scrollToIndex({ index: targetIdx, animated: false });
        });
      }
      return;
    }
    if (isRedgifs) {
      void loadRedgifs({
        mode: redgifsMode,
        searchQuery: redgifsSearchQuery,
        searchMode: redgifsSearchMode,
        page: 1,
      });
      return;
    }
    void loadReels({ filter, reshuffle: false });
  }, [
    isScoped,
    isRedgifs,
    initialVideos,
    initialIndex,
    filter,
    redgifsMode,
    redgifsSearchQuery,
    redgifsSearchMode,
    folderFilterEnabled,
    selectedFolders,
    loadReels,
    loadRedgifs,
  ]);

  // Prefetch near end
  useEffect(() => {
    if (isScoped || !hasMore || isLoadingMore || isLoading) return;
    if (activeIndex < videos.length - 4) return;
    if (isRedgifs) {
      void loadRedgifs({
        mode: redgifsModeRef.current,
        searchQuery: redgifsSearchRef.current.query,
        searchMode: redgifsSearchRef.current.mode,
        page: redgifsPageRef.current + 1,
        append: true,
      });
      return;
    }
    void loadReels({
      filter: filterRef.current,
      offset: videos.length,
      append: true,
    });
  }, [isScoped, isRedgifs, activeIndex, videos.length, hasMore, isLoadingMore, isLoading, loadReels, loadRedgifs]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ReelViewToken[] }) => {
      if (!viewableItems?.length) return;
      const top = viewableItems.find((v) => v.isViewable && v.index != null);
      if (top?.index != null) {
        setActiveIndex(top.index);
      }
    }
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 70,
  }).current;

  const handleScroll = (e: any) => {
    const y = e.nativeEvent.contentOffset.y as number;
    const delta = y - lastOffsetY.current;

    if (Math.abs(delta) > 8) {
      if (delta > 0 && y > 40) {
        setChromeVisible(false);
      } else if (delta < 0) {
        setChromeVisible(true);
      }
      lastOffsetY.current = y;
    }

    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (y > 40) {
      hideTimer.current = setTimeout(() => setChromeVisible(false), 1600);
    } else {
      setChromeVisible(true);
    }
  };

  const toMediaFile = (reel: ReelItemData): MediaFile => ({
    id: reel.id,
    name: reel.name,
    path: reel.path,
    folder: reel.folder,
    size: reel.size,
    extension: reel.extension,
    type: "video",
    mimeType: reel.mimeType || "video/mp4",
    modifiedAt: reel.modifiedAt,
    source: reel.source,
    provider: reel.provider,
    isAdult: reel.isAdult,
    thumbnailUrl: reel.thumbnailUrl,
    remoteUrl: reel.remoteUrl,
    metadataJson: reel.metadataJson,
  });

  const handleToggleFavorite = async (reel: ReelItemData) => {
    const file = toMediaFile(reel);

    setVideos((prev) =>
      prev.map((v) =>
        v.path === reel.path ? { ...v, isFavorite: !v.isFavorite } : v
      )
    );

    const ok = await toggleFavorite(file);
    if (!ok) {
      setVideos((prev) =>
        prev.map((v) =>
          v.path === reel.path ? { ...v, isFavorite: !!reel.isFavorite } : v
        )
      );
    } else if (
      ((!isRedgifs && filter === "favorites") || (isRedgifs && redgifsMode === "favorites")) &&
      reel.isFavorite
    ) {
      setVideos((prev) => prev.filter((v) => v.path !== reel.path));
    }
  };

  const handleOpenInGallery = (reel: ReelItemData) => {
    setPreviewFile(toMediaFile(reel));
  };

  const handlePressSave = async (reel: ReelItemData) => {
    const file = toMediaFile(reel);
    if (reel.isSaved) {
      setSaveSheetFromToast(false);
      setSaveSheetFile(file);
      return;
    }

    // Optimistic quick-save to Main Save + show Instagram-style toast
    setVideos((prev) =>
      prev.map((v) => (v.path === reel.path ? { ...v, isSaved: true } : v))
    );
    const res = await quickSaveMedia(file);
    if (!res?.saved) {
      setVideos((prev) =>
        prev.map((v) => (v.path === reel.path ? { ...v, isSaved: false } : v))
      );
      return;
    }

    setToastFile(file);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToastFile(null);
    }, 3800);
  };

  const handleLongPressSave = (_reel: ReelItemData) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToastFile(null);
    if (isScoped && onCloseScoped) {
      onCloseScoped();
      return;
    }
    router.push("/saved" as Href);
  };

  const handleFilterChange = (next: ReelsFilter) => {
    showChrome();
    if (next === filter) return;
    setFilter(next);
  };

  const canGoBackFromEmpty =
    (isScoped && !!onCloseScoped) ||
    isRedgifs ||
    (!isScoped && !isRedgifs && filter === "favorites");

  const handleGoBack = useCallback(() => {
    showChrome();
    if (isScoped && onCloseScoped) {
      onCloseScoped();
      return true;
    }
    if (isRedgifs) {
      if (redgifsSearchQuery.trim().length > 0) {
        setRedgifsSearchQuery("");
        return true;
      }
      if (redgifsMode !== "trending") {
        setRedgifsMode("trending");
        return true;
      }
      resetActiveReelSource();
      return true;
    }
    if (filter === "favorites") {
      setFilter("all");
      return true;
    }
    return false;
  }, [
    filter,
    isRedgifs,
    isScoped,
    onCloseScoped,
    redgifsMode,
    redgifsSearchQuery,
    resetActiveReelSource,
    showChrome,
  ]);

  useEffect(() => {
    if (!isFocused || previewFile || saveSheetFile || redgifsSearchOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", handleGoBack);
    return () => sub.remove();
  }, [handleGoBack, isFocused, previewFile, redgifsSearchOpen, saveSheetFile]);

  const renderItem = useCallback(
    ({ item, index }: { item: ReelItemData; index: number }) => (
      <ReelItem
        reel={item}
        isActive={isFocused && !previewFile && index === activeIndex}
        isMuted={isMuted}
        serverUrl={serverUrl}
        height={pageHeight}
        onToggleMute={() => setIsMuted((m) => !m)}
        onToggleFavorite={handleToggleFavorite}
        onOpenInGallery={handleOpenInGallery}
        onPressSave={handlePressSave}
        onLongPressSave={handleLongPressSave}
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeIndex, isFocused, previewFile, isMuted, serverUrl, pageHeight]
  );

  const keyExtractor = useCallback(
    (item: ReelItemData, index: number) => `${item.path}-${index}`,
    []
  );

  const getItemLayout = useCallback(
    (_: any, index: number) => ({
      length: pageHeight,
      offset: pageHeight * index,
      index,
    }),
    [pageHeight]
  );

  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const h = e.nativeEvent.layout.height;
        if (h > 0 && Math.abs(h - pageHeight) > 2) setPageHeight(h);
      }}
    >
      <StatusBar barStyle="light-content" />

      {/* Top filter chrome — auto-hides on scroll */}
      <View
        pointerEvents={chromeVisible ? "box-none" : "none"}
        style={[
          styles.chrome,
          {
            paddingTop: Math.max(insets.top, Platform.OS === "android" ? 12 : 8) + 4,
            opacity: chromeVisible ? 1 : 0,
            transform: [{ translateY: chromeVisible ? 0 : -80 }],
          },
        ]}
      >
        <View style={styles.chromeRow}>
          {isScoped ? (
            <TouchableOpacity
              onPress={onCloseScoped}
              style={styles.scopedBackBtn}
              activeOpacity={0.85}
            >
              <ChevronLeft size={18} color="#fff" />
              <Text style={styles.scopedTitle} numberOfLines={1}>
                {scopedTitle || "Saved"}
              </Text>
            </TouchableOpacity>
          ) : isRedgifs ? (
            <View style={styles.segment}>
              <TouchableOpacity
                onPress={() => {
                  setRedgifsSearchQuery("");
                  setRedgifsMode("trending");
                  showChrome();
                }}
                style={[
                  styles.segmentBtn,
                  styles.segmentBtnCompact,
                  !redgifsSearchQuery && redgifsMode === "trending" && styles.segmentBtnActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.segmentText,
                    !redgifsSearchQuery && redgifsMode === "trending" && styles.segmentTextActive,
                  ]}
                >
                  Trending
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setRedgifsSearchQuery("");
                  setRedgifsMode("top7");
                  showChrome();
                }}
                style={[
                  styles.segmentBtn,
                  styles.segmentBtnCompact,
                  !redgifsSearchQuery && redgifsMode === "top7" && styles.segmentBtnActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.segmentText,
                    !redgifsSearchQuery && redgifsMode === "top7" && styles.segmentTextActive,
                  ]}
                >
                  Top
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setRedgifsSearchQuery("");
                  setRedgifsMode("favorites");
                  showChrome();
                }}
                style={[
                  styles.segmentBtn,
                  styles.segmentBtnCompact,
                  !redgifsSearchQuery && redgifsMode === "favorites" && styles.segmentBtnActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.segmentText,
                    !redgifsSearchQuery && redgifsMode === "favorites" && styles.segmentTextActive,
                  ]}
                >
                  Liked
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.segment}>
              <TouchableOpacity
                onPress={() => handleFilterChange("all")}
                style={[styles.segmentBtn, filter === "all" && styles.segmentBtnActive]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.segmentText,
                    filter === "all" && styles.segmentTextActive,
                  ]}
                >
                  All
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleFilterChange("favorites")}
                style={[
                  styles.segmentBtn,
                  filter === "favorites" && styles.segmentBtnActive,
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.segmentText,
                    filter === "favorites" && styles.segmentTextActive,
                  ]}
                >
                  Favorites
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.chromeRight}>
            {total > 0 ? (
              <Text style={styles.counter}>
                {Math.min(activeIndex + 1, total)}/{total}
              </Text>
            ) : null}
            {isRedgifs ? (
              <View style={styles.shuffleBtn}>
                <TouchableOpacity
                  style={styles.searchPillMain}
                  onPress={() => setRedgifsSearchOpen(true)}
                  activeOpacity={0.85}
                >
                  <Search size={14} color="#f43f5e" />
                  <Text style={styles.shuffleText} numberOfLines={1}>
                    {redgifsSearchQuery
                      ? redgifsSearchMode === "creator"
                        ? `@${redgifsSearchQuery}`
                        : redgifsSearchMode === "niche"
                        ? `/${redgifsSearchQuery}`
                        : redgifsSearchQuery
                      : "Search"}
                  </Text>
                </TouchableOpacity>
                {redgifsSearchQuery ? (
                  <TouchableOpacity
                    onPress={() => {
                      setRedgifsSearchQuery("");
                      showChrome();
                    }}
                    hitSlop={8}
                  >
                    <X size={12} color="#a3a3a3" />
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {!isScoped ? (
              <TouchableOpacity
                style={styles.shuffleBtn}
                onPress={() => {
                  showChrome();
                  if (isRedgifs) {
                    void loadRedgifs({
                      mode: redgifsMode,
                      searchQuery: redgifsSearchQuery,
                      searchMode: redgifsSearchMode,
                      page: 1,
                    });
                  } else {
                    void loadReels({ filter, reshuffle: true });
                  }
                }}
                activeOpacity={0.85}
              >
                <RefreshCw size={14} color="#fff" />
                {!isRedgifs ? <Text style={styles.shuffleText}>Shuffle</Text> : null}
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={isRedgifs ? "#f43f5e" : "#fff"} />
          <Text style={styles.loadingText}>
            {isRedgifs ? "Loading RedGifs…" : "Loading reels…"}
          </Text>
        </View>
      ) : null}

      {!isLoading && videos.length === 0 ? (
        <View style={styles.center}>
          <View style={styles.emptyIcon}>
            {isRedgifs ? (
              <Flame size={48} color="#f43f5e" />
            ) : (
              <Clapperboard size={48} color="rgba(255,255,255,0.5)" />
            )}
          </View>
          <Text style={styles.emptyTitle}>
            {isRedgifs
              ? redgifsMode === "favorites"
                ? "No liked RedGifs yet"
                : "No RedGifs videos found"
              : filter === "favorites"
              ? "No favorite videos yet"
              : "No videos found"}
          </Text>
          <Text style={styles.emptyBody}>
            {error ||
              (isRedgifs
                ? redgifsMode === "favorites"
                  ? "Tap Like on any RedGifs video to see it here."
                  : "Verify RedGifs connection in Settings or try another search."
                : folderFilterEnabled && selectedFolders.length > 0
                ? "No videos in the selected folders. Change the folder filter in Gallery options."
                : filter === "favorites"
                ? "Like videos from All reels or the gallery to see them here."
                : "Add media folders in Settings and scan your library first.")}
          </Text>
          <View style={styles.emptyActions}>
            {canGoBackFromEmpty ? (
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => {
                  void handleGoBack();
                }}
                activeOpacity={0.85}
              >
                <ChevronLeft size={16} color="#fafafa" />
                <Text style={styles.backBtnText}>
                  {isRedgifs && !redgifsSearchQuery && redgifsMode === "trending"
                    ? "Back to Reels"
                    : "Go Back"}
                </Text>
              </TouchableOpacity>
            ) : null}
            {!isScoped ? (
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={() => {
                  showChrome();
                  if (isRedgifs) {
                    void loadRedgifs({
                      mode: redgifsMode,
                      searchQuery: redgifsSearchQuery,
                      searchMode: redgifsSearchMode,
                      page: 1,
                    });
                  } else {
                    void loadReels({ filter, reshuffle: true });
                  }
                }}
                activeOpacity={0.85}
              >
                <RefreshCw size={16} color="#000000" />
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}

      {!isLoading && videos.length > 0 ? (
        <FlatList
          ref={listRef}
          data={videos}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          pagingEnabled
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          snapToInterval={pageHeight}
          snapToAlignment="start"
          disableIntervalMomentum
          getItemLayout={getItemLayout}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={1}
          removeClippedSubviews
          ListFooterComponent={
            isLoadingMore ? (
              <View style={{ height: 64, justifyContent: "center" }}>
                <ActivityIndicator color="#fff" />
              </View>
            ) : undefined
          }
        />
      ) : null}

      <FilePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        playlist={videos}
      />

      <SaveToastBanner
        visible={!!toastFile}
        file={toastFile}
        folderName="Main Save"
        bottomOffset={Math.max(insets.bottom, 12) + 28}
        onSaveToFolder={() => {
          if (!toastFile) return;
          setSaveSheetFromToast(true);
          setSaveSheetFile(toastFile);
        }}
        onDismiss={() => setToastFile(null)}
      />

      <SaveFolderSheet
        visible={!!saveSheetFile}
        file={saveSheetFile}
        openedFromToast={saveSheetFromToast}
        onClose={() => {
          setSaveSheetFile(null);
          setSaveSheetFromToast(false);
        }}
      />

      <RedgifsSearchModal
        visible={redgifsSearchOpen}
        initialQuery={redgifsSearchQuery}
        initialMode={redgifsSearchMode}
        onApply={(q, m, opts) => {
          preferredGifIdRef.current = opts?.selectedGifId || null;
          setRedgifsSearchQuery(q);
          setRedgifsSearchMode(m);
          showChrome();
        }}
        onClose={() => setRedgifsSearchOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000",
  },
  chrome: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 40,
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  chromeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: "rgba(0,0,0,0.4)",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    padding: 4,
  },
  segmentBtn: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 999,
  },
  segmentBtnCompact: {
    paddingHorizontal: 11,
  },
  segmentBtnActive: {
    backgroundColor: "#fff",
  },
  segmentText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 13,
    fontWeight: "700",
  },
  segmentTextActive: {
    color: "#000",
  },
  chromeRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  counter: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  shuffleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.4)",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  shuffleText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
    maxWidth: 110,
  },
  searchPillMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  scopedBackBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.45)",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: "70%",
  },
  scopedTitle: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28,
    gap: 10,
  },
  loadingText: {
    color: "rgba(255,255,255,0.6)",
    fontSize: 14,
    marginTop: 8,
  },
  emptyIcon: {
    padding: 20,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
    marginBottom: 6,
  },
  emptyTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
  emptyBody: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 13,
    textAlign: "center",
    lineHeight: 18,
    maxWidth: 320,
  },
  emptyActions: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    flexWrap: "wrap",
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  backBtnText: {
    color: "#fafafa",
    fontWeight: "700",
    fontSize: 13,
  },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#e5e5e5",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  retryText: {
    color: "#000000",
    fontWeight: "700",
    fontSize: 13,
  },
});
