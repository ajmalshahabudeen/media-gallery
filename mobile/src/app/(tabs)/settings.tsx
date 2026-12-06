import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  Switch,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  FolderPlus,
  Trash2,
  Server,
  RefreshCw,
  LogOut,
  User as UserIcon,
  Shield,
  Folder,
  Upload,
  LayoutGrid,
  Newspaper,
  Lock,
  ShieldAlert,
  Flame,
  LogIn,
  KeyRound,
} from "lucide-react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useMobileStore } from "../../store/useMobileStore";
import { ServerConfigModal } from "../../components/ServerConfigModal";
import { MediaUploadSheet } from "../../components/MediaUploadSheet";
import { RedgifsLoginModal } from "../../components/RedgifsLoginModal";
import { beginExternalActivity, endExternalActivity } from "../../components/AppLockGate";
import { canUseDeviceLock, promptDeviceLock } from "../../lib/app-lock";

export default function SettingsScreen() {
  const router = useRouter();
  const {
    user,
    serverUrl,
    folders,
    addFolder,
    removeFolder,
    scanMedia,
    isScanning,
    logout,
    galleryLayout,
    setGalleryLayout,
    appLockEnabled,
    setAppLockEnabled,
    adultPolicy,
    adultContentEnabled,
    enabledAdultProviders,
    redgifsSession,
    fetchAdultPolicy,
    setAdultContentEnabled,
    setAdultProviderEnabled,
    refreshRedgifsSession,
    connectRedgifsGuest,
    disconnectRedgifs,
  } = useMobileStore();

  const [folderInput, setFolderInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [showServerModal, setShowServerModal] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [showRedgifsLogin, setShowRedgifsLogin] = useState(false);
  const [lockBusy, setLockBusy] = useState(false);
  const [adultBusy, setAdultBusy] = useState(false);

  useFocusEffect(
    React.useCallback(() => {
      void fetchAdultPolicy();
      void refreshRedgifsSession();
    }, [fetchAdultPolicy, refreshRedgifsSession])
  );

  const handleAddFolder = async () => {
    if (!folderInput.trim()) {
      Alert.alert("Error", "Please enter a folder path.");
      return;
    }
    setAdding(true);
    const res = await addFolder(folderInput.trim());
    setAdding(false);

    if (res.success) {
      setFolderInput("");
      Alert.alert("Success", "Media folder added!");
    } else {
      Alert.alert("Error", res.error || "Could not add folder. Check server permissions.");
    }
  };

  const handleRemoveFolder = (id: string, name?: string) => {
    Alert.alert(
      "Remove Folder",
      `Are you sure you want to remove ${name || "this folder"} from Media Library?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            await removeFolder(id);
          },
        },
      ]
    );
  };

  const handleToggleAppLock = async (next: boolean) => {
    if (lockBusy) return;
    setLockBusy(true);
    try {
      if (next) {
        const available = await canUseDeviceLock();
        if (!available.ok) {
          Alert.alert("Screen lock required", available.reason || "Set a device lock first.");
          return;
        }
        const result = await promptDeviceLock("Enable app lock");
        if (!result.success) {
          if (result.error && result.error !== "cancelled") {
            Alert.alert("Could not enable", result.error);
          }
          return;
        }
        await setAppLockEnabled(true);
      } else {
        const result = await promptDeviceLock("Disable app lock");
        if (!result.success) {
          if (result.error && result.error !== "cancelled") {
            Alert.alert("Could not disable", result.error);
          }
          return;
        }
        await setAppLockEnabled(false);
      }
    } finally {
      setLockBusy(false);
    }
  };

  const handleToggleAdultContent = async (next: boolean) => {
    if (adultBusy) return;
    if (!next) {
      await setAdultContentEnabled(false);
      return;
    }

    setAdultBusy(true);
    try {
      const check = await canUseDeviceLock();
      if (check.ok) {
        beginExternalActivity();
        try {
          const authRes = await promptDeviceLock("Enable adult content");
          if (!authRes.success) {
            if (authRes.error && authRes.error !== "cancelled") {
              Alert.alert("Verification failed", authRes.error);
            }
            return;
          }
        } finally {
          endExternalActivity();
        }
      }
      await setAdultContentEnabled(true);
    } finally {
      setAdultBusy(false);
    }
  };

  const handleGuestRedgifsConnect = async () => {
    setAdultBusy(true);
    const res = await connectRedgifsGuest();
    setAdultBusy(false);
    if (!res.success) {
      Alert.alert("RedGifs Connection Failed", res.error || "Check server connection.");
    }
  };

  const handleSignOut = () => {
    Alert.alert("Sign Out", "Are you sure you want to sign out?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: async () => {
          await logout();
          router.replace("/(auth)/sign-in");
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container} edges={["bottom"]}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Title */}
        <Text style={styles.title}>Settings</Text>

        {/* Profile Card */}
        <View style={styles.card}>
          <View style={styles.profileRow}>
            <View style={styles.avatarCircle}>
              <UserIcon size={24} color="#fafafa" />
            </View>

            <View style={styles.profileDetails}>
              <Text style={styles.userName}>{user?.name || "User"}</Text>
              <Text style={styles.userEmail}>{user?.email || "user@example.com"}</Text>
              {user?.role === "admin" && (
                <View style={styles.adminBadge}>
                  <Shield size={10} color="#a855f7" />
                  <Text style={styles.adminBadgeText}>ADMINISTRATOR</Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* Server Connection Section */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Server size={18} color="#fafafa" />
            <Text style={styles.cardTitle}>LAN Server Settings</Text>
          </View>

          <Text style={styles.serverUrlText} numberOfLines={1}>
            {serverUrl}
          </Text>

          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => setShowServerModal(true)}
          >
            <Text style={styles.actionBtnText}>Configure / Test Connection</Text>
          </TouchableOpacity>
        </View>

        {/* App lock */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Lock size={18} color="#fafafa" />
            <Text style={styles.cardTitle}>App lock</Text>
          </View>
          <Text style={styles.cardSub}>
            When enabled, Server Gallery asks for your device screen lock (fingerprint, face, PIN, or pattern) on open and when you return from the background.
          </Text>
          <View style={styles.lockRow}>
            <Text style={styles.lockLabel}>{appLockEnabled ? "On" : "Off"}</Text>
            <Switch
              value={appLockEnabled}
              onValueChange={(value) => void handleToggleAppLock(value)}
              disabled={lockBusy}
              trackColor={{ false: "#262626", true: "#ffffff" }}
              thumbColor={appLockEnabled ? "#000000" : "#a3a3a3"}
              ios_backgroundColor="#262626"
            />
          </View>
        </View>

        {/* Adult Content — strictly visible ONLY when Admin policy permits */}
        {adultPolicy?.effectiveAllowed ? (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <ShieldAlert size={18} color="#f43f5e" />
              <Text style={styles.cardTitle}>Adult Content</Text>
            </View>
            <Text style={styles.cardSub}>
              Enabled by administrator. Turn on Adult Content and individual providers to switch Reels by long-pressing the Reels tab icon.
            </Text>

            <View style={styles.lockRow}>
              <Text style={styles.lockLabel}>
                Enable Adult Content ({adultContentEnabled ? "On" : "Off"})
              </Text>
              <Switch
                value={adultContentEnabled}
                onValueChange={(val) => void handleToggleAdultContent(val)}
                disabled={adultBusy}
                trackColor={{ false: "#262626", true: "#f43f5e" }}
                thumbColor={adultContentEnabled ? "#ffffff" : "#a3a3a3"}
                ios_backgroundColor="#262626"
              />
            </View>

            {adultContentEnabled ? (
              <View style={styles.adultNestedBox}>
                {adultPolicy.providers
                  .filter((p) => p.enabled)
                  .map((provider) => {
                    const isProviderOn = !!enabledAdultProviders[provider.id];
                    return (
                      <View key={provider.id} style={styles.adultProviderBlock}>
                        <View style={styles.lockRow}>
                          <View style={styles.providerLabelRow}>
                            <Flame size={15} color={isProviderOn ? "#f43f5e" : "#737373"} />
                            <Text style={styles.providerLabel}>{provider.label}</Text>
                          </View>
                          <Switch
                            value={isProviderOn}
                            onValueChange={(val) => void setAdultProviderEnabled(provider.id, val)}
                            trackColor={{ false: "#262626", true: "#f43f5e" }}
                            thumbColor={isProviderOn ? "#ffffff" : "#a3a3a3"}
                            ios_backgroundColor="#262626"
                          />
                        </View>

                        {provider.id === "redgifs" && isProviderOn ? (
                          <View style={styles.redgifsLoginBox}>
                            <View style={styles.redgifsStatusRow}>
                              <Text style={styles.redgifsStatusTitle}>RedGifs Session</Text>
                              <View
                                style={[
                                  styles.statusPill,
                                  redgifsSession.connected
                                    ? styles.statusPillActive
                                    : styles.statusPillIdle,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.statusPillText,
                                    redgifsSession.connected && styles.statusPillTextActive,
                                  ]}
                                >
                                  {redgifsSession.connected
                                    ? redgifsSession.mode === "account"
                                      ? redgifsSession.username
                                        ? `Signed in (${redgifsSession.username})`
                                        : "Account Token"
                                      : "Guest Token"
                                    : "Not Connected"}
                                </Text>
                              </View>
                            </View>

                            <View style={styles.redgifsBtnRow}>
                              <TouchableOpacity
                                style={styles.redgifsPrimaryBtn}
                                onPress={() => setShowRedgifsLogin(true)}
                              >
                                <LogIn size={14} color="#000000" />
                                <Text style={styles.redgifsPrimaryBtnText}>
                                  {redgifsSession.mode === "account"
                                    ? "Re-authenticate"
                                    : "RedGifs Login"}
                                </Text>
                              </TouchableOpacity>

                              {!redgifsSession.connected ? (
                                <TouchableOpacity
                                  style={styles.redgifsSecondaryBtn}
                                  onPress={() => void handleGuestRedgifsConnect()}
                                  disabled={adultBusy}
                                >
                                  <KeyRound size={14} color="#fafafa" />
                                  <Text style={styles.redgifsSecondaryBtnText}>Guest</Text>
                                </TouchableOpacity>
                              ) : (
                                <TouchableOpacity
                                  style={styles.redgifsSecondaryBtn}
                                  onPress={() => void disconnectRedgifs()}
                                >
                                  <Text style={styles.redgifsDisconnectText}>Disconnect</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>
                        ) : null}
                      </View>
                    );
                  })}

                {adultPolicy.providers.filter((p) => p.enabled).length === 0 ? (
                  <Text style={styles.noProvidersText}>
                    No adult providers are currently enabled by the administrator.
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Home layout — mobile only */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Newspaper size={18} color="#fafafa" />
            <Text style={styles.cardTitle}>Home layout</Text>
          </View>
          <Text style={styles.cardSub}>
            Switch the gallery between the classic cards view and a tight Instagram-style square grid.
          </Text>
          <View style={styles.layoutRow}>
            <TouchableOpacity
              style={[styles.layoutChoice, galleryLayout === "grid" && styles.layoutChoiceActive]}
              onPress={() => setGalleryLayout("grid")}
            >
              <LayoutGrid size={16} color={galleryLayout === "grid" ? "#000000" : "#a3a3a3"} />
              <Text
                style={[
                  styles.layoutChoiceText,
                  galleryLayout === "grid" && styles.layoutChoiceTextActive,
                ]}
              >
                Gallery
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.layoutChoice, galleryLayout === "feed" && styles.layoutChoiceActive]}
              onPress={() => setGalleryLayout("feed")}
            >
              <Newspaper size={16} color={galleryLayout === "feed" ? "#000000" : "#a3a3a3"} />
              <Text
                style={[
                  styles.layoutChoiceText,
                  galleryLayout === "feed" && styles.layoutChoiceTextActive,
                ]}
              >
                Instagram grid
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Media Folders Section */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Folder size={18} color="#fafafa" />
            <Text style={styles.cardTitle}>Media Library Folders</Text>
          </View>

          <Text style={styles.cardSub}>
            Folders configured on your host server for indexing photos, videos, and music.
          </Text>

          {/* Add Folder Form */}
          <View style={styles.addFolderRow}>
            <TextInput
              style={styles.folderInput}
              placeholder="e.g. C:\Media or /host_drives/c/Media"
              placeholderTextColor="#737373"
              value={folderInput}
              onChangeText={setFolderInput}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <TouchableOpacity
              style={styles.addBtn}
              onPress={handleAddFolder}
              disabled={adding}
            >
              {adding ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <FolderPlus size={18} color="#000000" />
              )}
            </TouchableOpacity>
          </View>

          {/* Folders List */}
          {folders.map((f) => (
            <View key={f.id} style={styles.folderItem}>
              <View style={styles.folderInfo}>
                <Text style={styles.folderPath} numberOfLines={1}>
                  {f.path}
                </Text>
                {f.name ? <Text style={styles.folderName}>{f.name}</Text> : null}
              </View>

              <TouchableOpacity
                onPress={() => handleRemoveFolder(f.id, f.name || f.path)}
                style={styles.deleteFolderBtn}
              >
                <Trash2 size={16} color="#ef4444" />
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {folders.length > 0 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Upload size={18} color="#fafafa" />
              <Text style={styles.cardTitle}>Upload photos & videos</Text>
            </View>
            <Text style={styles.cardSub}>
              Choose or create a folder inside your media library, then pick multiple photos or videos.
            </Text>
            <TouchableOpacity style={styles.actionBtn} onPress={() => setShowUpload(true)}>
              <Text style={styles.actionBtnText}>Choose folder & upload</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Scan Actions */}
        <TouchableOpacity
          style={styles.scanBtn}
          onPress={() => scanMedia(true)}
          disabled={isScanning}
        >
          {isScanning ? (
            <ActivityIndicator color="#000000" size="small" />
          ) : (
            <RefreshCw size={18} color="#000000" />
          )}
          <Text style={styles.scanBtnText}>
            {isScanning ? "Scanning Media Library..." : "Trigger Full Library Rescan"}
          </Text>
        </TouchableOpacity>

        {/* Sign Out Button */}
        <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut}>
          <LogOut size={18} color="#ef4444" />
          <Text style={styles.signOutBtnText}>Sign Out</Text>
        </TouchableOpacity>
      </ScrollView>

      <ServerConfigModal
        visible={showServerModal}
        onClose={() => setShowServerModal(false)}
      />
      <MediaUploadSheet visible={showUpload} onClose={() => setShowUpload(false)} />
      <RedgifsLoginModal
        visible={showRedgifsLogin}
        onClose={() => setShowRedgifsLogin(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000000",
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 44,
    paddingBottom: 100,
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
    color: "#fafafa",
    marginBottom: 16,
  },
  card: {
    backgroundColor: "#171717",
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: "#262626",
    marginBottom: 14,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#171717",
    borderColor: "#262626",
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  profileDetails: {
    flex: 1,
  },
  userName: {
    fontSize: 16,
    fontWeight: "700",
    color: "#fafafa",
  },
  userEmail: {
    fontSize: 12,
    color: "#a3a3a3",
    marginTop: 2,
  },
  adminBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(168, 85, 247, 0.15)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    alignSelf: "flex-start",
    marginTop: 6,
  },
  adminBadgeText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#c084fc",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#fafafa",
  },
  cardSub: {
    fontSize: 12,
    color: "#737373",
    marginBottom: 12,
  },
  serverUrlText: {
    fontSize: 13,
    color: "#d4d4d4",
    backgroundColor: "#000000",
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
  },
  actionBtn: {
    backgroundColor: "#262626",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  actionBtnText: {
    color: "#fafafa",
    fontSize: 13,
    fontWeight: "600",
  },
  layoutRow: {
    flexDirection: "row",
    gap: 8,
  },
  layoutChoice: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#000000",
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#262626",
  },
  layoutChoiceActive: {
    backgroundColor: "#ffffff",
    borderColor: "#ffffff",
  },
  layoutChoiceText: {
    color: "#a3a3a3",
    fontSize: 13,
    fontWeight: "700",
  },
  layoutChoiceTextActive: {
    color: "#000000",
  },
  lockRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  lockLabel: {
    color: "#fafafa",
    fontSize: 14,
    fontWeight: "700",
  },
  addFolderRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  folderInput: {
    flex: 1,
    backgroundColor: "#000000",
    color: "#fafafa",
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 13,
    borderWidth: 1,
    borderColor: "#262626",
  },
  addBtn: {
    backgroundColor: "#ffffff",
    paddingHorizontal: 14,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  folderItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#000000",
    padding: 10,
    borderRadius: 8,
    marginTop: 6,
  },
  folderInfo: {
    flex: 1,
    marginRight: 10,
  },
  folderPath: {
    fontSize: 12,
    color: "#e5e5e5",
  },
  folderName: {
    fontSize: 10,
    color: "#737373",
    marginTop: 2,
  },
  deleteFolderBtn: {
    padding: 6,
  },
  scanBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#ffffff",
    paddingVertical: 14,
    borderRadius: 12,
    marginBottom: 14,
  },
  scanBtnText: {
    color: "#000000",
    fontSize: 14,
    fontWeight: "700",
  },
  signOutBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(239, 68, 68, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.3)",
    paddingVertical: 12,
    borderRadius: 12,
  },
  signOutBtnText: {
    color: "#ef4444",
    fontSize: 14,
    fontWeight: "700",
  },
  adultNestedBox: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#262626",
    gap: 12,
  },
  adultProviderBlock: {
    backgroundColor: "#000000",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#262626",
    gap: 10,
  },
  providerLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  providerLabel: {
    color: "#fafafa",
    fontSize: 14,
    fontWeight: "700",
  },
  noProvidersText: {
    color: "#737373",
    fontSize: 12,
  },
  redgifsLoginBox: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#1f1f1f",
    gap: 10,
  },
  redgifsStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  redgifsStatusTitle: {
    fontSize: 12,
    color: "#a3a3a3",
    fontWeight: "600",
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPillIdle: {
    backgroundColor: "#262626",
  },
  statusPillActive: {
    backgroundColor: "rgba(244, 63, 94, 0.16)",
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#a3a3a3",
  },
  statusPillTextActive: {
    color: "#fda4af",
  },
  redgifsBtnRow: {
    flexDirection: "row",
    gap: 8,
  },
  redgifsPrimaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#fafafa",
    paddingVertical: 9,
    borderRadius: 8,
  },
  redgifsPrimaryBtnText: {
    color: "#000000",
    fontSize: 12,
    fontWeight: "700",
  },
  redgifsSecondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: "#171717",
    borderWidth: 1,
    borderColor: "#262626",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  redgifsSecondaryBtnText: {
    color: "#fafafa",
    fontSize: 12,
    fontWeight: "600",
  },
  redgifsDisconnectText: {
    color: "#f87171",
    fontSize: 12,
    fontWeight: "600",
  },
});
