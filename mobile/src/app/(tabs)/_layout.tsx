import React, { useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Tabs, Redirect, useRouter, type Href } from "expo-router";
import {
  Image as ImageIcon,
  Star,
  Settings,
  ShieldAlert,
  Clapperboard,
  Flame,
} from "lucide-react-native";
import { useMobileStore } from "../../store/useMobileStore";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { instagramTabBarStyle } from "../../components/tab-bar-style";
import { ReelSourcePopover } from "../../components/ReelSourcePopover";
import {
  getVisibleReelProviders,
  resolveSourceAfterPolicyChange,
  type ReelProviderId,
} from "../../lib/reel-providers";

function TabIcon({
  focused,
  Icon,
  accentColor,
  showDot,
}: {
  focused: boolean;
  Icon: typeof ImageIcon;
  accentColor?: string;
  showDot?: boolean;
}) {
  const activeFill = accentColor || "#fafafa";
  return (
    <View style={styles.orb}>
      <Icon
        size={24}
        color={focused ? (accentColor ? "#ffffff" : "#000000") : accentColor || "#a3a3a3"}
        fill={focused ? activeFill : "transparent"}
        strokeWidth={focused ? 2.4 : 1.7}
      />
      {showDot ? <View style={[styles.dot, { backgroundColor: accentColor || "#f43f5e" }]} /> : null}
    </View>
  );
}

export default function TabsLayout() {
  const router = useRouter();
  const {
    user,
    authChecked,
    isAuthenticated,
    adultPolicy,
    adultContentEnabled,
    enabledAdultProviders,
    activeReelSource,
    setActiveReelSource,
  } = useMobileStore();
  const insets = useSafeAreaInsets();
  const [popoverOpen, setPopoverOpen] = useState(false);

  const visibleProviders = useMemo(
    () =>
      getVisibleReelProviders({
        adultPolicy,
        adultContentEnabled,
        enabledAdultProviders,
      }),
    [adultPolicy, adultContentEnabled, enabledAdultProviders]
  );

  const effectiveSource = useMemo(
    () =>
      resolveSourceAfterPolicyChange(activeReelSource, {
        adultPolicy,
        adultContentEnabled,
        enabledAdultProviders,
      }),
    [activeReelSource, adultPolicy, adultContentEnabled, enabledAdultProviders]
  );

  const canSwitchSources = visibleProviders.length > 1;

  if (authChecked && !isAuthenticated) {
    return <Redirect href="/(auth)/sign-in" />;
  }

  const isAdmin = user?.role === "admin";
  const isRedgifsActive = effectiveSource === "redgifs";
  const tabBarHeight = 52 + insets.bottom;

  const handleSelectSource = (next: ReelProviderId) => {
    setActiveReelSource(next);
    router.navigate("/(tabs)/reels" as Href);
  };

  return (
    <>
      <Tabs
        detachInactiveScreens={false}
        screenOptions={{
          headerShown: false,
          freezeOnBlur: false,
          tabBarShowLabel: false,
          animation: "none",
          tabBarHideOnKeyboard: true,
          tabBarStyle: instagramTabBarStyle(true, insets.bottom),
          tabBarItemStyle: {
            height: 48,
            paddingTop: 0,
            paddingBottom: 0,
            paddingHorizontal: 0,
            margin: 0,
            justifyContent: "center",
            alignItems: "center",
          },
          tabBarIconStyle: {
            width: 28,
            height: 28,
            marginTop: 0,
            marginBottom: 0,
          },
          tabBarLabelStyle: {
            display: "none",
            height: 0,
            fontSize: 0,
          },
          tabBarActiveTintColor: "#fafafa",
          tabBarInactiveTintColor: "#737373",
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Gallery",
            tabBarIcon: ({ focused }) => <TabIcon focused={focused} Icon={ImageIcon} />,
          }}
        />
        <Tabs.Screen
          name="reels"
          options={{
            title: isRedgifsActive ? "RedGifs" : "Reels",
            lazy: true,
            tabBarButton: (props) => {
              const {
                onPress,
                onLongPress,
                style,
                children,
                accessibilityState,
                accessibilityLabel,
                testID,
              } = props as any;
              return (
                <Pressable
                  onPress={onPress}
                  onLongPress={(e) => {
                    if (canSwitchSources) {
                      setPopoverOpen(true);
                      return;
                    }
                    onLongPress?.(e);
                  }}
                  delayLongPress={350}
                  accessibilityState={accessibilityState}
                  accessibilityLabel={accessibilityLabel}
                  testID={testID}
                  android_ripple={
                    Platform.OS === "android"
                      ? { color: "rgba(255,255,255,0.08)", borderless: true }
                      : undefined
                  }
                  style={style}
                >
                  {children}
                </Pressable>
              );
            },
            tabBarIcon: ({ focused }) => (
              <TabIcon
                focused={focused}
                Icon={isRedgifsActive ? Flame : Clapperboard}
                accentColor={isRedgifsActive ? "#f43f5e" : undefined}
                showDot={canSwitchSources && !isRedgifsActive}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="favorites"
          options={{
            title: "Saved",
            tabBarIcon: ({ focused }) => <TabIcon focused={focused} Icon={Star} />,
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: "Settings",
            tabBarIcon: ({ focused }) => <TabIcon focused={focused} Icon={Settings} />,
          }}
        />
        <Tabs.Screen
          name="admin"
          options={{
            title: "Admin",
            href: isAdmin ? undefined : null,
            tabBarIcon: ({ focused }) => <TabIcon focused={focused} Icon={ShieldAlert} />,
          }}
        />
      </Tabs>

      <ReelSourcePopover
        visible={popoverOpen && canSwitchSources}
        bottomOffset={tabBarHeight + 12}
        providers={visibleProviders}
        activeSource={effectiveSource}
        onSelect={handleSelectSource}
        onClose={() => setPopoverOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  orb: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  dot: {
    position: "absolute",
    top: 1,
    right: 0,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});
