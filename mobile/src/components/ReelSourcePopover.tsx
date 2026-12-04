import React from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Check, Clapperboard, Flame, ShieldAlert, Sparkles } from "lucide-react-native";
import type { ReelProviderId, ReelProviderSpec } from "../lib/reel-providers";

interface Props {
  visible: boolean;
  bottomOffset: number;
  providers: ReelProviderSpec[];
  activeSource: ReelProviderId;
  onSelect: (source: ReelProviderId) => void;
  onClose: () => void;
}

function ProviderIcon({
  iconKey,
  color,
}: {
  iconKey: ReelProviderSpec["iconKey"];
  color: string;
}) {
  if (iconKey === "flame") return <Flame size={18} color={color} />;
  if (iconKey === "sparkles") return <Sparkles size={18} color={color} />;
  return <Clapperboard size={18} color={color} />;
}

export function ReelSourcePopover({
  visible,
  bottomOffset,
  providers,
  activeSource,
  onSelect,
  onClose,
}: Props) {
  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.popover, { bottom: bottomOffset }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.header}>
            <ShieldAlert size={13} color="#a3a3a3" />
            <Text style={styles.headerText}>Switch Reels Source</Text>
          </View>

          <View style={styles.list}>
            {providers.map((item) => {
              const selected = activeSource === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[styles.row, selected && styles.rowSelected]}
                  activeOpacity={0.75}
                  onPress={() => {
                    onSelect(item.id);
                    onClose();
                  }}
                >
                  <View
                    style={[
                      styles.iconWrap,
                      {
                        borderColor: selected
                          ? item.accentColor
                          : "rgba(255,255,255,0.12)",
                      },
                    ]}
                  >
                    <ProviderIcon
                      iconKey={item.iconKey}
                      color={selected ? item.accentColor : "#d4d4d4"}
                    />
                  </View>

                  <View style={styles.meta}>
                    <View style={styles.labelRow}>
                      <Text style={styles.label}>{item.label}</Text>
                      {item.isAdult ? (
                        <View style={styles.adultBadge}>
                          <Text style={styles.adultBadgeText}>18+</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.sub} numberOfLines={1}>
                      {item.subtitle}
                    </Text>
                  </View>

                  {selected ? (
                    <View style={[styles.checkWrap, { backgroundColor: item.accentColor }]}>
                      <Check size={13} color="#000000" strokeWidth={3} />
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  popover: {
    position: "absolute",
    left: 24,
    right: 24,
    maxWidth: 360,
    alignSelf: "center",
    backgroundColor: "#141414",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    padding: 12,
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 18,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 6,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.1)",
    marginBottom: 8,
  },
  headerText: {
    color: "#a3a3a3",
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  list: {
    gap: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(255,255,255,0.03)",
    borderWidth: 1,
    borderColor: "transparent",
  },
  rowSelected: {
    backgroundColor: "rgba(255,255,255,0.09)",
    borderColor: "rgba(255,255,255,0.18)",
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#090909",
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  meta: {
    flex: 1,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  label: {
    color: "#fafafa",
    fontSize: 14,
    fontWeight: "700",
  },
  adultBadge: {
    backgroundColor: "rgba(244, 63, 94, 0.2)",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  adultBadgeText: {
    color: "#fda4af",
    fontSize: 9,
    fontWeight: "800",
  },
  sub: {
    color: "#8c8c8c",
    fontSize: 11,
    marginTop: 2,
  },
  checkWrap: {
    width: 22,
    height: 22,
    borderRadius: 11,
    justifyContent: "center",
    alignItems: "center",
  },
});
