import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Image } from "expo-image";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  BadgeCheck,
  Flame,
  Hash,
  Play,
  Search,
  User,
  X,
} from "lucide-react-native";
import {
  apiFetch,
  buildRedgifsStreamUrl,
  resolveMediaThumbnailUrl,
} from "../lib/api";
import { useMobileStore } from "../store/useMobileStore";
import type { ReelItemData } from "./preview/ReelItem";

export type RedgifsSearchMode = "gifs" | "creator" | "niche";

interface SuggestionItem {
  name: string;
  count: number;
}

interface CreatorItem {
  username: string;
  name?: string | null;
  verified?: boolean;
  followers?: number;
  gifs?: number;
  thumbnail?: string | null;
}

interface NicheItem {
  id: string;
  name: string;
  gifs: number;
  subscribers: number;
  thumbnail?: string | null;
}

interface Props {
  visible: boolean;
  initialQuery: string;
  initialMode: RedgifsSearchMode;
  onApply: (
    query: string,
    mode: RedgifsSearchMode,
    opts?: { selectedGifId?: string }
  ) => void;
  onClose: () => void;
}

function formatCompactCount(num?: number | null): string {
  const n = Number(num || 0);
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function RedgifsSearchModal({
  visible,
  initialQuery,
  initialMode,
  onApply,
  onClose,
}: Props) {
  const { serverUrl, sessionToken } = useMobileStore();
  const [query, setQuery] = useState(initialQuery);
  const [mode, setMode] = useState<RedgifsSearchMode>(initialMode);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [previewVideos, setPreviewVideos] = useState<ReelItemData[]>([]);
  const [creators, setCreators] = useState<CreatorItem[]>([]);
  const [niches, setNiches] = useState<NicheItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setQuery(initialQuery);
    setMode(initialMode);
  }, [visible, initialQuery, initialMode]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const trimmed = query.trim();

    const timer = setTimeout(async () => {
      setLoading(true);
      setSearchError(null);
      try {
        if (mode === "niche") {
          const res = await apiFetch(
            `/api/redgifs/search?mode=niches&q=${encodeURIComponent(trimmed)}&limit=25`
          );
          const data = await res.json().catch(() => ({}));
          if (cancelled) return;
          if (!res.ok) {
            setSearchError(data?.error || `Failed to load niches (HTTP ${res.status})`);
            setNiches([]);
          } else {
            setNiches(Array.isArray(data.niches) ? data.niches : []);
          }
        } else if (mode === "creator") {
          const cleanCreator = trimmed.replace(/^@+/, "");
          const res = await apiFetch(
            `/api/redgifs/search?mode=creators&q=${encodeURIComponent(cleanCreator)}&limit=25`
          );
          const data = await res.json().catch(() => ({}));
          if (cancelled) return;
          if (!res.ok) {
            setSearchError(data?.error || `Failed to load creators (HTTP ${res.status})`);
            setCreators([]);
          } else {
            setCreators(Array.isArray(data.creators) ? data.creators : []);
          }
        } else {
          const sugPromise = apiFetch(
            `/api/redgifs/search?mode=suggest&q=${encodeURIComponent(trimmed)}`
          );
          const vidPromise =
            trimmed.length > 0
              ? apiFetch(
                  `/api/redgifs/search?mode=gifs&q=${encodeURIComponent(trimmed)}&order=trending&limit=12`
                )
              : Promise.resolve(null);

          const [sugRes, vidRes] = await Promise.all([sugPromise, vidPromise]);
          const sugData = await sugRes.json().catch(() => ({}));
          const vidData = vidRes ? await vidRes.json().catch(() => ({})) : null;

          if (cancelled) return;

          if (sugRes.ok) {
            setSuggestions(Array.isArray(sugData.suggestions) ? sugData.suggestions : []);
          } else {
            setSuggestions([]);
          }

          if (vidRes) {
            if (vidRes.ok) {
              setPreviewVideos(Array.isArray(vidData?.videos) ? vidData.videos : []);
            } else {
              setPreviewVideos([]);
              if (!sugRes.ok) {
                setSearchError(vidData?.error || sugData?.error || "Search request failed");
              }
            }
          } else {
            setPreviewVideos([]);
            if (!sugRes.ok) {
              setSearchError(sugData?.error || `Failed to load tags (HTTP ${sugRes.status})`);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setSearchError(
            err instanceof Error ? err.message : "Network error searching RedGifs"
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, query, mode]);

  const submit = (
    overrideQuery?: string,
    overrideMode?: RedgifsSearchMode,
    opts?: { selectedGifId?: string }
  ) => {
    const m = overrideMode ?? mode;
    const rawQ = (overrideQuery ?? query).trim();
    const q = m === "creator" ? rawQ.replace(/^@+/, "") : rawQ;
    onApply(q, m, opts);
    onClose();
  };

  const trimmedQuery = query.trim();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Flame size={18} color="#f43f5e" />
            <Text style={styles.title}>Search RedGifs</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <X size={20} color="#fafafa" />
          </TouchableOpacity>
        </View>

        {/* Search mode tabs */}
        <View style={styles.modeRow}>
          <TouchableOpacity
            style={[styles.modeBtn, mode === "gifs" && styles.modeBtnActive]}
            onPress={() => setMode("gifs")}
          >
            <Hash size={13} color={mode === "gifs" ? "#000" : "#a3a3a3"} />
            <Text style={[styles.modeText, mode === "gifs" && styles.modeTextActive]}>
              Tags
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.modeBtn, mode === "creator" && styles.modeBtnActive]}
            onPress={() => setMode("creator")}
          >
            <User size={13} color={mode === "creator" ? "#000" : "#a3a3a3"} />
            <Text style={[styles.modeText, mode === "creator" && styles.modeTextActive]}>
              Creator
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.modeBtn, mode === "niche" && styles.modeBtnActive]}
            onPress={() => setMode("niche")}
          >
            <Flame size={13} color={mode === "niche" ? "#000" : "#a3a3a3"} />
            <Text style={[styles.modeText, mode === "niche" && styles.modeTextActive]}>
              Niches
            </Text>
          </TouchableOpacity>
        </View>

        {/* Search Bar */}
        <View style={styles.searchBarRow}>
          <View style={styles.inputWrap}>
            <Search size={16} color="#737373" />
            <TextInput
              style={styles.input}
              placeholder={
                mode === "creator"
                  ? "Search RedGifs creators..."
                  : mode === "niche"
                  ? "Search RedGifs niches..."
                  : "Search tags or videos..."
              }
              placeholderTextColor="#737373"
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => submit()}
            />
            {query.length > 0 ? (
              <TouchableOpacity onPress={() => setQuery("")} hitSlop={8}>
                <X size={15} color="#737373" />
              </TouchableOpacity>
            ) : null}
          </View>

          <TouchableOpacity style={styles.goBtn} onPress={() => submit()}>
            <Text style={styles.goBtnText}>Go</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {loading ? (
            <ActivityIndicator size="small" color="#f43f5e" style={{ marginVertical: 12 }} />
          ) : null}

          {searchError ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorBannerText}>{searchError}</Text>
            </View>
          ) : null}

          {mode === "gifs" ? (
            <>
              {trimmedQuery.length > 0 ? (
                <TouchableOpacity
                  style={styles.directQueryBtn}
                  onPress={() => submit(trimmedQuery, "gifs")}
                >
                  <Search size={15} color="#f43f5e" />
                  <Text style={styles.directQueryText}>
                    Search videos for &quot;{trimmedQuery}&quot;
                  </Text>
                </TouchableOpacity>
              ) : null}

              {suggestions.length > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>
                    {trimmedQuery ? "Tag Suggestions" : "Trending Tags"}
                  </Text>
                  <View style={styles.chipGrid}>
                    {suggestions.map((item) => (
                      <TouchableOpacity
                        key={item.name}
                        style={styles.chip}
                        onPress={() => submit(item.name, "gifs")}
                      >
                        <Text style={styles.chipText}>#{item.name}</Text>
                        {item.count > 0 ? (
                          <Text style={styles.chipCount}>
                            {formatCompactCount(item.count)}
                          </Text>
                        ) : null}
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ) : null}

              {trimmedQuery.length > 0 && previewVideos.length > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Matching Videos</Text>
                  <View style={styles.videoList}>
                    {previewVideos.map((vid) => {
                      const thumbUri = resolveMediaThumbnailUrl(serverUrl, vid, sessionToken);
                      return (
                        <TouchableOpacity
                          key={vid.id}
                          style={styles.videoRow}
                          onPress={() =>
                            submit(trimmedQuery, "gifs", { selectedGifId: vid.id })
                          }
                        >
                          <View style={styles.videoThumbWrap}>
                            {thumbUri ? (
                              <Image
                                source={{ uri: thumbUri }}
                                style={styles.videoThumb}
                                contentFit="cover"
                              />
                            ) : (
                              <View style={styles.videoThumbPlaceholder}>
                                <Play size={16} color="#737373" />
                              </View>
                            )}
                          </View>
                          <View style={styles.rowMeta}>
                            <Text style={styles.nicheName} numberOfLines={1}>
                              {vid.name}
                            </Text>
                            <Text style={styles.nicheMeta} numberOfLines={1}>
                              {vid.folder || "RedGifs"}
                            </Text>
                          </View>
                          <Play size={15} color="#f43f5e" />
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {!loading &&
              !searchError &&
              trimmedQuery.length > 0 &&
              suggestions.length === 0 &&
              previewVideos.length === 0 ? (
                <Text style={styles.emptySearchText}>
                  No matching tags or videos found for &quot;{trimmedQuery}&quot;.
                </Text>
              ) : null}
            </>
          ) : null}

          {mode === "creator" ? (
            <>
              {trimmedQuery.length > 0 ? (
                <TouchableOpacity
                  style={styles.directQueryBtn}
                  onPress={() => submit(trimmedQuery, "creator")}
                >
                  <User size={15} color="#f43f5e" />
                  <Text style={styles.directQueryText}>
                    Open creator @{trimmedQuery.replace(/^@+/, "")}
                  </Text>
                </TouchableOpacity>
              ) : null}

              {creators.length > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>
                    {trimmedQuery ? "Matching Creators" : "Trending Creators"}
                  </Text>
                  <View style={styles.nicheList}>
                    {creators.map((creator) => {
                      const avatarUri =
                        creator.thumbnail && creator.thumbnail.startsWith("https://")
                          ? buildRedgifsStreamUrl(serverUrl, creator.thumbnail, sessionToken)
                          : null;
                      return (
                        <TouchableOpacity
                          key={creator.username}
                          style={styles.nicheRow}
                          onPress={() => submit(creator.username, "creator")}
                        >
                          <View style={styles.creatorLeft}>
                            {avatarUri ? (
                              <Image
                                source={{ uri: avatarUri }}
                                style={styles.avatarImg}
                                contentFit="cover"
                              />
                            ) : (
                              <View style={styles.avatarFallback}>
                                <User size={16} color="#a3a3a3" />
                              </View>
                            )}
                            <View style={styles.rowMeta}>
                              <View style={styles.creatorNameRow}>
                                <Text style={styles.nicheName} numberOfLines={1}>
                                  {creator.name || creator.username}
                                </Text>
                                {creator.verified ? (
                                  <BadgeCheck size={14} color="#38bdf8" />
                                ) : null}
                              </View>
                              <Text style={styles.nicheMeta} numberOfLines={1}>
                                @{creator.username} · {formatCompactCount(creator.followers)}{" "}
                                followers · {formatCompactCount(creator.gifs)} GIFs
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.nicheId}>View</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : !loading && !searchError ? (
                <Text style={styles.emptySearchText}>
                  {trimmedQuery
                    ? `No creators found matching "${trimmedQuery}".`
                    : "No creators available right now."}
                </Text>
              ) : null}
            </>
          ) : null}

          {mode === "niche" ? (
            <>
              {niches.length > 0 ? (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>
                    {trimmedQuery ? "Matching Niches" : "Popular Niches"}
                  </Text>
                  <View style={styles.nicheList}>
                    {niches.map((niche) => {
                      const thumbUri =
                        niche.thumbnail && niche.thumbnail.startsWith("https://")
                          ? buildRedgifsStreamUrl(serverUrl, niche.thumbnail, sessionToken)
                          : null;
                      return (
                        <TouchableOpacity
                          key={niche.id}
                          style={styles.nicheRow}
                          onPress={() => submit(niche.id, "niche")}
                        >
                          <View style={styles.creatorLeft}>
                            {thumbUri ? (
                              <Image
                                source={{ uri: thumbUri }}
                                style={styles.nicheThumbImg}
                                contentFit="cover"
                              />
                            ) : (
                              <View style={styles.avatarFallback}>
                                <Flame size={16} color="#f43f5e" />
                              </View>
                            )}
                            <View style={styles.rowMeta}>
                              <Text style={styles.nicheName} numberOfLines={1}>
                                {niche.name}
                              </Text>
                              <Text style={styles.nicheMeta} numberOfLines={1}>
                                {formatCompactCount(niche.gifs)} GIFs ·{" "}
                                {formatCompactCount(niche.subscribers)} subscribers
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.nicheId} numberOfLines={1}>
                            /{niche.id}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : !loading && !searchError ? (
                <Text style={styles.emptySearchText}>
                  {trimmedQuery
                    ? `No niches found matching "${trimmedQuery}".`
                    : "No niches available right now."}
                </Text>
              ) : null}
            </>
          ) : null}

          {initialQuery ? (
            <TouchableOpacity
              style={styles.clearSearchBtn}
              onPress={() => submit("", "gifs")}
            >
              <Text style={styles.clearSearchText}>Clear Search Filter</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000000",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#262626",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    color: "#fafafa",
    fontSize: 16,
    fontWeight: "700",
  },
  closeBtn: {
    padding: 6,
  },
  modeRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  modeBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
  },
  modeBtnActive: {
    backgroundColor: "#fafafa",
    borderColor: "#fafafa",
  },
  modeText: {
    color: "#a3a3a3",
    fontSize: 12,
    fontWeight: "700",
  },
  modeTextActive: {
    color: "#000000",
  },
  searchBarRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  inputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
  },
  input: {
    flex: 1,
    color: "#fafafa",
    fontSize: 14,
  },
  goBtn: {
    backgroundColor: "#f43f5e",
    paddingHorizontal: 16,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  goBtnText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 13,
  },
  body: {
    padding: 16,
    gap: 16,
    paddingBottom: 36,
  },
  errorBanner: {
    backgroundColor: "rgba(239, 68, 68, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.35)",
    borderRadius: 10,
    padding: 12,
  },
  errorBannerText: {
    color: "#fca5a5",
    fontSize: 12,
    fontWeight: "600",
  },
  directQueryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "rgba(244, 63, 94, 0.35)",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  directQueryText: {
    color: "#fafafa",
    fontSize: 13,
    fontWeight: "700",
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    color: "#a3a3a3",
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  chipGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: {
    color: "#fafafa",
    fontSize: 12,
    fontWeight: "600",
  },
  chipCount: {
    color: "#737373",
    fontSize: 11,
  },
  videoList: {
    gap: 8,
  },
  videoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    borderRadius: 10,
    padding: 8,
  },
  videoThumbWrap: {
    width: 48,
    height: 48,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: "#0a0a0a",
  },
  videoThumb: {
    width: "100%",
    height: "100%",
  },
  videoThumbPlaceholder: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  nicheList: {
    gap: 8,
  },
  nicheRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    borderRadius: 10,
    padding: 12,
  },
  creatorLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatarImg: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#262626",
  },
  nicheThumbImg: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: "#262626",
  },
  avatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#0a0a0a",
    borderWidth: 1,
    borderColor: "#262626",
    justifyContent: "center",
    alignItems: "center",
  },
  rowMeta: {
    flex: 1,
  },
  creatorNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  nicheName: {
    color: "#fafafa",
    fontSize: 14,
    fontWeight: "700",
    flexShrink: 1,
  },
  nicheMeta: {
    color: "#737373",
    fontSize: 11,
    marginTop: 2,
  },
  nicheId: {
    color: "#f43f5e",
    fontSize: 12,
    fontWeight: "600",
    maxWidth: 110,
  },
  emptySearchText: {
    color: "#737373",
    fontSize: 13,
    textAlign: "center",
    paddingVertical: 16,
  },
  clearSearchBtn: {
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  clearSearchText: {
    color: "#fda4af",
    fontSize: 13,
    fontWeight: "700",
  },
});
