import React, { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Flame, KeyRound, RefreshCw, X } from "lucide-react-native";
import { useMobileStore } from "../store/useMobileStore";

let NativeWebView: React.ComponentType<any> | null = null;
try {
  // Dynamically resolved so an older APK build won't crash on startup if WebView native code isn't linked yet.
  NativeWebView = require("react-native-webview").WebView;
} catch {
  NativeWebView = null;
}

interface Props {
  visible: boolean;
  onClose: () => void;
}

const TOKEN_CAPTURE_SCRIPT = `
(function() {
  if (window.__mediaGalleryRedgifsHooked) return;
  window.__mediaGalleryRedgifsHooked = true;

  function looksLikeJwt(val) {
    return typeof val === "string" && val.split(".").length === 3 && val.length > 40;
  }

  function decodeJwtSub(jwt) {
    try {
      var parts = jwt.split(".");
      if (parts.length !== 3) return null;
      var payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      return payload && (payload.username || payload.sub || payload.name || null);
    } catch (e) {
      return null;
    }
  }

  function reportToken(token, source) {
    if (!looksLikeJwt(token)) return;
    try {
      var sub = decodeJwtSub(token);
      if (sub && String(sub).toLowerCase().indexOf("temporary") !== -1) {
        return;
      }
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
        JSON.stringify({ type: "REDGIFS_TOKEN", token: token, username: sub, source: source })
      );
    } catch (e) {}
  }

  function scanStorage() {
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        var v = k ? window.localStorage.getItem(k) : null;
        if (!v) continue;
        if (looksLikeJwt(v)) {
          reportToken(v, "localStorage:" + k);
        } else if (v.indexOf("{") === 0) {
          try {
            var obj = JSON.parse(v);
            var candidate = obj && (obj.token || obj.accessToken || obj.access_token || obj.jwt);
            if (looksLikeJwt(candidate)) reportToken(candidate, "localStorage:" + k);
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      try {
        var hdrs = init && init.headers;
        var auth = null;
        if (hdrs && typeof hdrs.get === "function") {
          auth = hdrs.get("Authorization") || hdrs.get("authorization");
        } else if (hdrs && typeof hdrs === "object") {
          auth = hdrs.Authorization || hdrs.authorization;
        }
        if (typeof auth === "string" && auth.toLowerCase().indexOf("bearer ") === 0) {
          reportToken(auth.slice(7).trim(), "fetch");
        }
      } catch (e) {}
      return origFetch.apply(this, arguments);
    };
  }

  setInterval(scanStorage, 1500);
  setTimeout(scanStorage, 600);
})();
true;
`;

export function RedgifsLoginModal({ visible, onClose }: Props) {
  const { saveRedgifsAccount, connectRedgifsGuest } = useMobileStore();
  const webViewRef = useRef<any>(null);
  const [loading, setLoading] = useState(true);
  const [guestBusy, setGuestBusy] = useState(false);
  const [statusNote, setStatusNote] = useState(
    "Sign in on RedGifs below, or use a Guest Session via scrazzz/redgifs temporary token."
  );

  const webUrl = useMemo(() => "https://www.redgifs.com/login", []);

  const handleGuestConnect = async () => {
    setGuestBusy(true);
    const res = await connectRedgifsGuest();
    setGuestBusy(false);
    if (res.success) {
      Alert.alert(
        "RedGifs Connected",
        "Connected using scrazzz/redgifs temporary token (/v2/auth/temporary)."
      );
      onClose();
    } else {
      Alert.alert("Connection Failed", res.error || "Could not connect to RedGifs service.");
    }
  };

  const handleMessage = async (event: { nativeEvent: { data: string } }) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg?.type === "REDGIFS_TOKEN" && typeof msg.token === "string") {
        await saveRedgifsAccount(msg.token, typeof msg.username === "string" ? msg.username : null);
        setStatusNote("RedGifs session captured!");
        Alert.alert(
          "RedGifs Signed In",
          msg.username
            ? `Captured RedGifs session for ${msg.username}.`
            : "Captured RedGifs account token."
        );
        onClose();
      }
    } catch {
      // ignore non-JSON WebView messages
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Flame size={18} color="#f43f5e" />
            <Text style={styles.title}>RedGifs Login</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={() => webViewRef.current?.reload?.()}
            >
              <RefreshCw size={18} color="#d4d4d4" />
            </TouchableOpacity>
            <TouchableOpacity style={styles.iconBtn} onPress={onClose}>
              <X size={20} color="#fafafa" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusNote}</Text>
          <TouchableOpacity
            style={styles.guestBtn}
            onPress={() => void handleGuestConnect()}
            disabled={guestBusy}
          >
            {guestBusy ? (
              <ActivityIndicator size="small" color="#000000" />
            ) : (
              <>
                <KeyRound size={14} color="#000000" />
                <Text style={styles.guestBtnText}>Use Guest Session (/v2/auth/temporary)</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {NativeWebView ? (
          <View style={styles.webWrap}>
            {loading ? (
              <View style={styles.loadingOverlay} pointerEvents="none">
                <ActivityIndicator size="large" color="#f43f5e" />
              </View>
            ) : null}
            <NativeWebView
              ref={webViewRef}
              source={{ uri: webUrl }}
              style={styles.webview}
              injectedJavaScriptBeforeContentLoaded={TOKEN_CAPTURE_SCRIPT}
              injectedJavaScript={TOKEN_CAPTURE_SCRIPT}
              onLoadStart={() => setLoading(true)}
              onLoadEnd={() => setLoading(false)}
              onMessage={(e: { nativeEvent: { data: string } }) => void handleMessage(e)}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              domStorageEnabled
              javaScriptEnabled
            />
          </View>
        ) : (
          <View style={styles.fallbackBox}>
            <Text style={styles.fallbackTitle}>WebView Native Module Unavailable</Text>
            <Text style={styles.fallbackText}>
              Rebuild the native APK to enable embedded RedGifs WebView sign-in, or tap &quot;Use Guest Session&quot; above to connect immediately via scrazzz/redgifs temporary token.
            </Text>
          </View>
        )}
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
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: "#fafafa",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconBtn: {
    padding: 6,
  },
  banner: {
    backgroundColor: "#171717",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#262626",
    gap: 8,
  },
  bannerText: {
    fontSize: 12,
    color: "#a3a3a3",
  },
  guestBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#fafafa",
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  guestBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#000000",
  },
  webWrap: {
    flex: 1,
    position: "relative",
  },
  webview: {
    flex: 1,
    backgroundColor: "#000000",
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  fallbackBox: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 28,
    gap: 10,
  },
  fallbackTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#fafafa",
    textAlign: "center",
  },
  fallbackText: {
    fontSize: 13,
    color: "#a3a3a3",
    textAlign: "center",
    lineHeight: 20,
  },
});
