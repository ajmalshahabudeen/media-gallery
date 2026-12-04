import React, { useEffect, useMemo } from "react";
import { StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ReelsFeed } from "../../components/preview/ReelsFeed";
import { useMobileStore } from "../../store/useMobileStore";
import { resolveSourceAfterPolicyChange } from "../../lib/reel-providers";

export default function ReelsScreen() {
  const {
    activeReelSource,
    adultPolicy,
    adultContentEnabled,
    enabledAdultProviders,
    resetActiveReelSource,
  } = useMobileStore();

  const effectiveSource = useMemo(
    () =>
      resolveSourceAfterPolicyChange(activeReelSource, {
        adultPolicy,
        adultContentEnabled,
        enabledAdultProviders,
      }),
    [activeReelSource, adultPolicy, adultContentEnabled, enabledAdultProviders]
  );

  useEffect(() => {
    if (activeReelSource !== effectiveSource) {
      resetActiveReelSource();
    }
  }, [activeReelSource, effectiveSource, resetActiveReelSource]);

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <ReelsFeed source={effectiveSource} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
});
