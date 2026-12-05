import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { Flame, KeyRound, RefreshCw, RotateCcw, UserCheck, X } from "lucide-react-native";
import { useMobileStore } from "../store/useMobileStore";
import { extractRedgifsUsername, isGuestRedgifsToken } from "../lib/redgifs-jwt";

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

  var mountTime = Date.now();
  var baselineToken = null;
  var baselineSettled = false;
  var reportedTokens = {};

  function looksLikeJwt(val) {
    return typeof val === "string" && val.split(".").length === 3 && val.length > 40;
  }

  function decodePayload(jwt) {
    try {
      var parts = jwt.split(".");
      if (parts.length !== 3 || !parts[1]) return null;
      var norm = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      var pad = norm + "====".slice((norm.length % 4) || 4);
      var str = atob(pad);
      return JSON.parse(str);
    } catch (e) {
      return null;
    }
  }

  function isGuestPayload(payload) {
    if (!payload || typeof payload !== "object") return true;
    if (payload.anonymous === true || payload.isGuest === true) return true;
    var sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
    var subLow = sub.toLowerCase();
    if (
      subLow.indexOf("client/") === 0 ||
      subLow.indexOf("temporary") !== -1 ||
      subLow.indexOf("guest") !== -1 ||
      subLow === "anon" ||
      subLow === "anonymous"
    ) {
      return true;
    }
    var hasIdentity =
      (typeof payload.username === "string" && payload.username.trim().length > 0) ||
      (typeof payload.email === "string" && payload.email.trim().length > 0) ||
      (typeof payload.name === "string" && payload.name.trim().length > 0) ||
      sub.length > 0;
    return !hasIdentity;
  }

  function extractUser(payload) {
    if (!payload) return null;
    if (typeof payload.username === "string" && payload.username.trim()) return payload.username.trim();
    if (typeof payload.name === "string" && payload.name.trim()) return payload.name.trim();
    if (typeof payload.sub === "string" && payload.sub.trim()) {
      return payload.sub.trim().replace(/^user\\//i, "");
    }
    return null;
  }

  function inspectToken(raw, source) {
    if (!raw || typeof raw !== "string") return;
    var token = raw.replace(/^Bearer\\s+/i, "").trim();
    if (!looksLikeJwt(token)) return;
    var payload = decodePayload(token);
    if (isGuestPayload(payload)) {
      return;
    }

    if (!baselineSettled && Date.now() - mountTime < 1800) {
      if (!baselineToken) {
        baselineToken = token;
        try {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: "REDGIFS_EXISTING_ACCOUNT",
              token: token,
              username: extractUser(payload),
              userAgent: navigator.userAgent || "",
              source: source
            })
          );
        } catch (e) {}
      }
      return;
    }

    if (reportedTokens[token]) return;
    reportedTokens[token] = true;

    try {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
        JSON.stringify({
          type: "REDGIFS_TOKEN",
          token: token,
          username: extractUser(payload),
          userAgent: navigator.userAgent || "",
          source: source,
          isFreshLogin: token !== baselineToken
        })
      );
    } catch (e) {}
  }

  function extractFromObject(obj, prefix) {
    if (!obj || typeof obj !== "object") return;
    var keys = ["token", "accessToken", "access_token", "jwt", "authToken"];
    for (var i = 0; i < keys.length; i++) {
      var val = obj[keys[i]];
      if (looksLikeJwt(val)) {
        inspectToken(val, prefix + "." + keys[i]);
      }
    }
  }

  function scanStorageObj(store, storeName) {
    try {
      for (var i = 0; i < store.length; i++) {
        var k = store.key(i);
        var v = k ? store.getItem(k) : null;
        if (!v) continue;
        if (looksLikeJwt(v)) {
          inspectToken(v, storeName + ":" + k);
        } else if (v.indexOf("{") === 0) {
          try {
            extractFromObject(JSON.parse(v), storeName + ":" + k);
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  function scanAll() {
    scanStorageObj(window.localStorage, "localStorage");
    scanStorageObj(window.sessionStorage, "sessionStorage");
    if (!baselineSettled && Date.now() - mountTime >= 1800) {
      baselineSettled = true;
    }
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
          inspectToken(auth, "fetch.req");
        }
      } catch (e) {}
      var p = origFetch.apply(this, arguments);
      try {
        var urlStr = typeof input === "string" ? input : (input && input.url) || "";
        if (urlStr.indexOf("api.redgifs.com") !== -1 && urlStr.indexOf("/auth/temporary") === -1) {
          p.then(function(resp) {
            try {
              resp.clone().json().then(function(body) {
                extractFromObject(body, "fetch.resp");
              }).catch(function() {});
            } catch (e) {}
          }).catch(function() {});
        }
      } catch (e) {}
      return p;
    };
  }

  if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
    var origSetHeader = window.XMLHttpRequest.prototype.setRequestHeader;
    window.XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
      try {
        if (String(name).toLowerCase() === "authorization" && typeof value === "string") {
          inspectToken(value, "xhr.req");
        }
      } catch (e) {}
      return origSetHeader.apply(this, arguments);
    };
  }

  setInterval(scanAll, 1200);
  setTimeout(scanAll, 400);
  setTimeout(function() { baselineSettled = true; }, 1900);
})();
true;
`;

export function RedgifsLoginModal({ visible, onClose }: Props) {
  const { saveRedgifsAccount, connectRedgifsGuest } = useMobileStore();
  const webViewRef = useRef<any>(null);
  const completedRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [guestBusy, setGuestBusy] = useState(false);
  const [existingAccount, setExistingAccount] = useState<{
    token: string;
    username: string | null;
    userAgent: string | null;
  } | null>(null);
  const [statusNote, setStatusNote] = useState(
    "Sign in to your RedGifs account below, or connect with a Guest Session."
  );

  useEffect(() => {
    if (visible) {
      completedRef.current = false;
      setExistingAccount(null);
      setStatusNote("Sign in to your RedGifs account below, or connect with a Guest Session.");
    }
  }, [visible]);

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

  const handleResetBrowser = () => {
    setExistingAccount(null);
    completedRef.current = false;
    webViewRef.current?.injectJavaScript?.(`
      try { window.localStorage.clear(); } catch (e) {}
      try { window.sessionStorage.clear(); } catch (e) {}
      try {
        document.cookie.split(";").forEach(function(c) {
          document.cookie = c.replace(/^ +/, "").replace(/=.*/, "=;expires=" + new Date(0).toUTCString() + ";path=/");
        });
      } catch (e) {}
      window.location.href = "https://www.redgifs.com/login";
      true;
    `);
    setStatusNote("Cleared RedGifs WebView session. Sign in below.");
  };

  const handleUseDetectedAccount = async (
    token: string,
    username: string | null,
    userAgent: string | null
  ) => {
    if (completedRef.current || isGuestRedgifsToken(token)) return;
    completedRef.current = true;
    try {
      const resolvedName = username || extractRedgifsUsername(token);
      await saveRedgifsAccount(token, resolvedName, userAgent);
      setStatusNote("RedGifs account connected!");
      Alert.alert(
        "RedGifs Signed In",
        resolvedName
          ? `Signed in to RedGifs as ${resolvedName}.`
          : "Signed in to your RedGifs account."
      );
      onClose();
    } catch {
      completedRef.current = false;
    }
  };

  const handleMessage = async (event: { nativeEvent: { data: string } }) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      const token = typeof msg?.token === "string" ? msg.token : "";
      if (!token || isGuestRedgifsToken(token)) {
        return;
      }

      const username = typeof msg.username === "string" ? msg.username : null;
      const userAgent = typeof msg.userAgent === "string" ? msg.userAgent : null;

      if (msg.type === "REDGIFS_EXISTING_ACCOUNT") {
        setExistingAccount({ token, username, userAgent });
        return;
      }

      if (msg.type === "REDGIFS_TOKEN") {
        if (!msg.isFreshLogin) {
          setExistingAccount({ token, username, userAgent });
          return;
        }
        await handleUseDetectedAccount(token, username, userAgent);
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
              onPress={handleResetBrowser}
              accessibilityLabel="Clear browser session"
            >
              <RotateCcw size={17} color="#d4d4d4" />
            </TouchableOpacity>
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
          {existingAccount ? (
            <View style={styles.existingBar}>
              <TouchableOpacity
                style={styles.useAccountBtn}
                onPress={() =>
                  void handleUseDetectedAccount(
                    existingAccount.token,
                    existingAccount.username,
                    existingAccount.userAgent
                  )
                }
              >
                <UserCheck size={14} color="#000000" />
                <Text style={styles.useAccountText}>
                  Use {existingAccount.username || "Existing Account"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.switchBtn} onPress={handleResetBrowser}>
                <Text style={styles.switchBtnText}>Switch</Text>
              </TouchableOpacity>
            </View>
          ) : null}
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
  existingBar: {
    flexDirection: "row",
    gap: 8,
  },
  useAccountBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#fda4af",
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  useAccountText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#000000",
  },
  switchBtn: {
    backgroundColor: "#262626",
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  switchBtnText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#fafafa",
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
