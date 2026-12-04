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
import { SafeAreaView } from "react-native-safe-area-context";
import { Flame, Hash, Search, User, X } from "lucide-react-native";
import { apiFetch } from "../lib/api";

export type RedgifsSearchMode = "gifs" | "creator" | "niche";

interface SuggestionItem {
  name: string;
  count: number;
}

interface NicheItem {
  id: string;
  name: string;
  gifs: number;
  subscribers: number;
}

interface Props {
  visible: boolean;
  initialQuery: string;
  initialMode: RedgifsSearchMode;
  onApply: (query: string, mode: RedgifsSearchMode) => void;
  onClose: () => void;
}

export function RedgifsSearchModal({
  visible,
  initialQuery,
  initialMode,
  onApply,
  onClose,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [mode, setMode] = useState<RedgifsSearchMode>(initialMode);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [niches, setNiches] = useState<NicheItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setQuery(initialQuery);
    setMode(initialMode);
  }, [visible, initialQuery, initialMode]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        if (mode === "niche" && !query.trim()) {
          const res = await apiFetch("/api/redgifs/search?mode=niche&q=");
          if (res.ok && !cancelled) {
            const data = await res.json();
            setNiches(data.niches || []);
          }
        } else if (mode === "gifs") {
          const res = await apiFetch(
            `/api/redgifs/search?mode=suggest&q=${encodeURIComponent(query.trim())}`
          );
          if (res.ok && !cancelled) {
            const data = await res.json();
            setSuggestions(data.suggestions || []);
          }
        }
      } catch {
        // ignore suggestion fetch errors
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, query, mode]);

  const submit = (overrideQuery?: string, overrideMode?: RedgifsSearchMode) => {
    const q = (overrideQuery ?? query).trim();
    const m = overrideMode ?? mode;
    onApply(q, m);
    onClose();
  };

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

        {/* Input */}
        <View style={styles.searchBarRow}>
          <View style={styles.inputWrap}>
            <Search size={16} color="#737373" />
            <TextInput
              style={styles.input}
              placeholder={
                mode === "creator"
                  ? "Enter RedGifs username..."
                  : mode === "niche"
                  ? "Enter niche ID (or pick below)..."
                  : "Search tags or keywords..."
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
              <TouchableOpacity onPress={() => setQuery("")}>
                <X size={15} color="#737373" />
              </TouchableOpacity>
            ) : null}
          </View>

          <TouchableOpacity style={styles.goBtn} onPress={() => submit()}>
            <Text style={styles.goBtnText}>Go</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {loading ? (
            <ActivityIndicator size="small" color="#f43f5e" style={{ marginVertical: 16 }} />
          ) : null}

          {mode === "gifs" && suggestions.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>
                {query.trim() ? "Tag Suggestions" : "Trending Tags"}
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
                      <Text style={styles.chipCount}>{item.count}</Text>
                    ) : null}
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          {mode === "niche" && niches.length > 0 ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Popular Niches</Text>
              <View style={styles.nicheList}>
                {niches.map((niche) => (
                  <TouchableOpacity
                    key={niche.id}
                    style={styles.nicheRow}
                    onPress={() => submit(niche.id, "niche")}
                  >
                    <View>
                      <Text style={styles.nicheName}>{niche.name}</Text>
                      <Text style={styles.nicheMeta}>
                        {niche.gifs} GIFs · {niche.subscribers} subscribers
                      </Text>
                    </View>
                    <Text style={styles.nicheId}>/{niche.id}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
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
  nicheList: {
    gap: 8,
  },
  nicheRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    borderRadius: 10,
    padding: 12,
  },
  nicheName: {
    color: "#fafafa",
    fontSize: 14,
    fontWeight: "700",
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
