import React from "react";
import { StatusBar } from "expo-status-bar";
import { useLocalSearchParams, useRouter } from "expo-router";
import { VideoPlayerView } from "../components/preview/VideoPlayerView";

export default function FullscreenVideoScreen() {
  const { uri, title, startAt } = useLocalSearchParams<{ uri: string; title?: string; startAt?: string }>();
  const router = useRouter();
  const position = Number(startAt);
  return (
    <>
      <StatusBar hidden />
      <VideoPlayerView
        uri={uri || ""}
        title={title}
        startAt={Number.isFinite(position) && position > 0 ? position : 0}
        fullscreen
        onExitFullscreen={() => router.back()}
      />
    </>
  );
}
