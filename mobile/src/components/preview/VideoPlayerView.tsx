import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  View,
  StyleSheet,
  useWindowDimensions,
  PanResponder,
  GestureResponderEvent,
  PanResponderGestureState,
} from "react-native";
import { useFocusEffect } from "expo-router";
import * as ScreenOrientation from "expo-screen-orientation";
import { useVideoPlayer, VideoView } from "expo-video";
import { YoutubePlayerOverlay, nextPlaybackRate } from "./youtube-player-overlay";

let Brightness: { getBrightnessAsync?: () => Promise<number>; setBrightnessAsync?: (v: number) => Promise<void> } | null =
  null;
try {
  Brightness = require("expo-brightness");
} catch {
  Brightness = null;
}

const DOUBLE_TAP_MS = 300;
const ZONE_LEFT = 0.35;
const ZONE_RIGHT = 0.65;
const SCRUB_DX_THRESHOLD = 14;
const SCRUB_AXIS_RATIO = 1.15;

const SIDE_ZONE = 0.22;
const SIDE_DY_THRESHOLD = 10;

interface Props {
  uri: string;
  fullscreen: boolean;
  onEnterFullscreen?: () => void;
  onExitFullscreen: () => void;
  startAt?: number;
  title?: string;
  onPrevVideo?: () => void;
  onNextVideo?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
}

export const VideoPlayerView: React.FC<Props> = ({
  uri,
  title,
  onPrevVideo,
  onNextVideo,
  hasPrev,
  hasNext,
  fullscreen,
  onEnterFullscreen,
  onExitFullscreen,
  startAt = 0,
}) => {
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [position, setPosition] = useState(startAt);
  const [duration, setDuration] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [showSkipHint, setShowSkipHint] = useState<"back" | "fwd" | null>(null);
  const [scrubOverlay, setScrubOverlay] = useState<{
    delta: number;
    target: number;
  } | null>(null);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [brightness, setBrightness] = useState(1);
  const [sideHud, setSideHud] = useState<{ kind: "volume" | "brightness"; value: number } | null>(null);

  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const positionRef = useRef(startAt);
  const durationRef = useRef(0);
  const isSeekingRef = useRef(false);
  const containerWidthRef = useRef(1);
  const containerHeightRef = useRef(1);
  const lastTapRef = useRef<{ time: number; x: number } | null>(null);
  const scrubActiveRef = useRef(false);
  const sideActiveRef = useRef<"volume" | "brightness" | null>(null);
  const sideStartRef = useRef(0);
  const volumeRef = useRef(1);
  const brightnessRef = useRef(1);
  const scrubStartPosRef = useRef(0);
  const scrubTargetRef = useRef(0);
  const grantXRef = useRef(0);
  const focusedRef = useRef(false);
  const mutedRef = useRef(false);

  const fullscreenRef = useRef(fullscreen);
  const landscapeCooldownUntil = useRef(0);
  const { width, height } = useWindowDimensions();

  const expoPlayer = useVideoPlayer(uri, (player) => {
    player.loop = false;
    // Expo disables timeUpdate events until a positive interval is set (seconds).
    player.timeUpdateEventInterval = 0.25;
  });

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    expoPlayer.muted = mutedRef.current;
    expoPlayer.play();
    return () => {
      focusedRef.current = false;
      try {
        expoPlayer.muted = true;
        expoPlayer.pause();
      } catch {
        // The native player may already have been released on unmount.
      }
    };
  }, [expoPlayer, uri]));

  useEffect(() => {
    positionRef.current = position;
  }, [position]);
  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);
  useEffect(() => {
    isSeekingRef.current = isSeeking;
  }, [isSeeking]);

  useEffect(() => {
    setPosition(startAt);
    setDuration(0);
    setShowControls(true);
    setScrubOverlay(null);
    setIsSeeking(false);
    let pendingSeek = startAt;
    const updateStatus = (status: typeof expoPlayer.status) => {
      setIsLoading(status === "idle" || status === "loading");
      setPlaybackFailed(status === "error");
      if (status === "readyToPlay") {
        setDuration(expoPlayer.duration);
        if (pendingSeek > 0) {
          expoPlayer.currentTime = pendingSeek;
          pendingSeek = 0;
        }
      }
    };
    const statusSub = expoPlayer.addListener("statusChange", ({ status }) => updateStatus(status));
    const timeSub = expoPlayer.addListener("timeUpdate", ({ currentTime }) => {
      if (!isSeekingRef.current) setPosition(currentTime);
    });
    const sourceSub = expoPlayer.addListener("sourceLoad", ({ duration }) => setDuration(duration));
    const playingSub = expoPlayer.addListener("playingChange", ({ isPlaying }) => {
      if (isPlaying && !focusedRef.current) {
        expoPlayer.muted = true;
        expoPlayer.pause();
        return;
      }
      setIsPlaying(isPlaying);
    });
    updateStatus(expoPlayer.status);
    setIsPlaying(expoPlayer.playing);
    return () => {
      statusSub.remove();
      timeSub.remove();
      sourceSub.remove();
      playingSub.remove();
    };
  }, [expoPlayer, uri, startAt]);

  const resetHideTimer = useCallback(() => {
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    if (isPlaying && showControls) {
      hideControlsTimer.current = setTimeout(() => setShowControls(false), 2800);
    }
  }, [isPlaying, showControls]);

  useEffect(() => {
    resetHideTimer();
    return () => {
      if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    };
  }, [resetHideTimer]);

  useEffect(() => {
    return () => {
      if (skipHintTimer.current) clearTimeout(skipHintTimer.current);
      if (singleTapTimer.current) clearTimeout(singleTapTimer.current);
    };
  }, []);

  const flashSkipHint = useCallback((dir: "back" | "fwd") => {
    setShowSkipHint(dir);
    if (skipHintTimer.current) clearTimeout(skipHintTimer.current);
    skipHintTimer.current = setTimeout(() => setShowSkipHint(null), 520);
  }, []);

  const seekAbsolute = useCallback(
    (value: number) => {
      const d = durationRef.current;
      const next = d > 0 ? Math.max(0, Math.min(d, value)) : Math.max(0, value);
      if (expoPlayer) {
        try {
          expoPlayer.currentTime = next;
        } catch {
          // ignore
        }
      }
      setPosition(next);
      positionRef.current = next;
    },
    [expoPlayer]
  );

  const handlePlayPause = useCallback(() => {
    if (!focusedRef.current) return;
    if (expoPlayer.playing) expoPlayer.pause();
    else expoPlayer.play();
    resetHideTimer();
  }, [expoPlayer, resetHideTimer]);

  const handleSkip = useCallback(
    (seconds: number) => {
      if (expoPlayer) {
        try {
          if (typeof expoPlayer.seekBy === "function") {
            expoPlayer.seekBy(seconds);
          } else {
            const d = expoPlayer.duration || durationRef.current || 0;
            const cur = expoPlayer.currentTime || positionRef.current || 0;
            expoPlayer.currentTime =
              d > 0 ? Math.max(0, Math.min(d, cur + seconds)) : Math.max(0, cur + seconds);
          }
          const cur = expoPlayer.currentTime;
          if (typeof cur === "number") {
            setPosition(cur);
            positionRef.current = cur;
          }
        } catch {
          // ignore
        }
      }
      flashSkipHint(seconds < 0 ? "back" : "fwd");
      resetHideTimer();
    },
    [expoPlayer, flashSkipHint, resetHideTimer]
  );

  const handleMuteToggle = () => {
    const next = !isMuted;
    mutedRef.current = next;
    setIsMuted(next);
    if (expoPlayer) expoPlayer.muted = next || !focusedRef.current;
  };

  const handleCycleSpeed = () => {
    const next = nextPlaybackRate(playbackRate);
    setPlaybackRate(next);
    if (expoPlayer) {
      try {
        expoPlayer.playbackRate = next;
      } catch {
        // ignore
      }
    }
    resetHideTimer();
  };

  const handleSeekStart = () => {
    setIsSeeking(true);
    isSeekingRef.current = true;
  };

  const handleSeekRatio = (ratio: number) => {
    const next = ratio * (durationRef.current || 0);
    setPosition(next);
    positionRef.current = next;
  };

  const handleSeekComplete = (ratio: number) => {
    seekAbsolute(ratio * (durationRef.current || 0));
    setIsSeeking(false);
    isSeekingRef.current = false;
    resetHideTimer();
  };

  useEffect(() => {
    fullscreenRef.current = fullscreen;
    setShowControls(true);
    if (!fullscreen) return;
    let active = true;
    void ScreenOrientation.unlockAsync().catch(() => {});
    Brightness?.getBrightnessAsync?.().then((value) => {
      if (active && Number.isFinite(value)) {
        brightnessRef.current = value;
        setBrightness(value);
      }
    }).catch(() => {});
    return () => {
      active = false;
      landscapeCooldownUntil.current = Date.now() + 900;
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreen && focusedRef.current && width > height && Date.now() >= landscapeCooldownUntil.current) {
      onEnterFullscreen?.();
    }
  }, [fullscreen, width, height, onEnterFullscreen]);

  const applyVolume = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(1, next));
      volumeRef.current = clamped;
      if (expoPlayer) {
        try {
          expoPlayer.volume = clamped;
          expoPlayer.muted = clamped <= 0.001;
          mutedRef.current = clamped <= 0.001;
          setIsMuted(mutedRef.current);
        } catch {
          // ignore
        }
      }
      setSideHud({ kind: "volume", value: clamped });
    },
    [expoPlayer]
  );

  const applyBrightness = useCallback((next: number) => {
    const clamped = Math.max(0.05, Math.min(1, next));
    brightnessRef.current = clamped;
    setBrightness(clamped);
    if (Brightness?.setBrightnessAsync) {
      Brightness.setBrightnessAsync(clamped).catch(() => {});
    }
    setSideHud({ kind: "brightness", value: clamped });
  }, []);

  const handleSurfaceTap = useCallback(
    (x: number) => {
      const width = containerWidthRef.current || 1;
      const now = Date.now();
      const last = lastTapRef.current;
      if (last && now - last.time < DOUBLE_TAP_MS) {
        if (singleTapTimer.current) {
          clearTimeout(singleTapTimer.current);
          singleTapTimer.current = null;
        }
        lastTapRef.current = null;
        const zone = x < width * ZONE_LEFT ? "left" : x > width * ZONE_RIGHT ? "right" : "center";
        if (zone === "left") {
          handleSkip(-10);
          return;
        }
        if (zone === "right") {
          handleSkip(10);
          return;
        }
        handlePlayPause();
        return;
      }
      lastTapRef.current = { time: now, x };
      if (singleTapTimer.current) clearTimeout(singleTapTimer.current);
      singleTapTimer.current = setTimeout(() => {
        if (lastTapRef.current && lastTapRef.current.time === now) {
          lastTapRef.current = null;
          setShowControls((prev) => !prev);
        }
        singleTapTimer.current = null;
      }, DOUBLE_TAP_MS);
    },
    [handlePlayPause, handleSkip]
  );

  const seekAbsoluteRef = useRef(seekAbsolute);
  const handleSurfaceTapRef = useRef(handleSurfaceTap);
  const resetHideTimerRef = useRef(resetHideTimer);
  const applyVolumeRef = useRef(applyVolume);
  const applyBrightnessRef = useRef(applyBrightness);
  useEffect(() => {
    seekAbsoluteRef.current = seekAbsolute;
    handleSurfaceTapRef.current = handleSurfaceTap;
    resetHideTimerRef.current = resetHideTimer;
    applyVolumeRef.current = applyVolume;
    applyBrightnessRef.current = applyBrightness;
  }, [applyBrightness, applyVolume, handleSurfaceTap, resetHideTimer, seekAbsolute]);

  const stablePan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g: PanResponderGestureState) => {
        const width = Math.max(1, containerWidthRef.current);
        const x = grantXRef.current;
        const onSide = x < width * SIDE_ZONE || x > width * (1 - SIDE_ZONE);
        if (fullscreenRef.current && onSide && Math.abs(g.dy) > SIDE_DY_THRESHOLD && Math.abs(g.dy) > Math.abs(g.dx)) {
          return true;
        }
        return Math.abs(g.dx) > SCRUB_DX_THRESHOLD && Math.abs(g.dx) > Math.abs(g.dy) * SCRUB_AXIS_RATIO;
      },
      onPanResponderTerminationRequest: () => !scrubActiveRef.current && !sideActiveRef.current,
      onPanResponderGrant: (e: GestureResponderEvent) => {
        scrubActiveRef.current = false;
        sideActiveRef.current = null;
        scrubStartPosRef.current = positionRef.current;
        scrubTargetRef.current = positionRef.current;
        grantXRef.current = e.nativeEvent.locationX ?? 0;
      },
      onPanResponderMove: (_e, g: PanResponderGestureState) => {
        const width = Math.max(1, containerWidthRef.current);
        const height = Math.max(1, containerHeightRef.current);
        const x = grantXRef.current;
        const onLeft = x < width * SIDE_ZONE;
        const onRight = x > width * (1 - SIDE_ZONE);
        const vertical = Math.abs(g.dy) > SIDE_DY_THRESHOLD && Math.abs(g.dy) > Math.abs(g.dx);
        if (fullscreenRef.current && (onLeft || onRight) && (vertical || sideActiveRef.current)) {
          if (!sideActiveRef.current) {
            sideActiveRef.current = onLeft ? "brightness" : "volume";
            sideStartRef.current = onLeft ? brightnessRef.current : volumeRef.current;
            if (singleTapTimer.current) {
              clearTimeout(singleTapTimer.current);
              singleTapTimer.current = null;
            }
            lastTapRef.current = null;
          }
          const delta = -g.dy / height;
          const next = sideStartRef.current + delta;
          if (sideActiveRef.current === "volume") applyVolumeRef.current(next);
          else applyBrightnessRef.current(next);
          return;
        }
        const horizontal =
          Math.abs(g.dx) > SCRUB_DX_THRESHOLD && Math.abs(g.dx) > Math.abs(g.dy) * SCRUB_AXIS_RATIO;
        if (!horizontal && !scrubActiveRef.current) return;
        const d = durationRef.current;
        const windowSec = d > 0 ? d : 30;
        const delta = (g.dx / width) * windowSec;
        const target =
          d > 0
            ? Math.max(0, Math.min(d, scrubStartPosRef.current + delta))
            : Math.max(0, scrubStartPosRef.current + delta);
        if (!scrubActiveRef.current) {
          scrubActiveRef.current = true;
          if (singleTapTimer.current) {
            clearTimeout(singleTapTimer.current);
            singleTapTimer.current = null;
          }
          lastTapRef.current = null;
          setIsSeeking(true);
          isSeekingRef.current = true;
        }
        scrubTargetRef.current = target;
        setPosition(target);
        setScrubOverlay({ delta: target - scrubStartPosRef.current, target });
      },
      onPanResponderRelease: (e: GestureResponderEvent) => {
        if (sideActiveRef.current) {
          sideActiveRef.current = null;
          setSideHud(null);
          resetHideTimerRef.current();
          return;
        }
        if (scrubActiveRef.current) {
          const target = scrubTargetRef.current;
          scrubActiveRef.current = false;
          setScrubOverlay(null);
          seekAbsoluteRef.current(target);
          setIsSeeking(false);
          isSeekingRef.current = false;
          resetHideTimerRef.current();
          return;
        }
        const x = e.nativeEvent.locationX ?? grantXRef.current;
        handleSurfaceTapRef.current(x);
      },
      onPanResponderTerminate: () => {
        if (sideActiveRef.current) {
          sideActiveRef.current = null;
          setSideHud(null);
        }
        if (scrubActiveRef.current) {
          scrubActiveRef.current = false;
          setScrubOverlay(null);
          seekAbsoluteRef.current(scrubTargetRef.current);
          setIsSeeking(false);
          isSeekingRef.current = false;
        }
      },
    })
  ).current;

  const dim = fullscreen && !Brightness?.setBrightnessAsync ? 1 - brightness : 0;

  return (
    <View
      style={[styles.container, fullscreen ? styles.fullscreen : styles.inline]}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        const h = e.nativeEvent.layout.height;
        if (w > 0) containerWidthRef.current = w;
        if (h > 0) containerHeightRef.current = h;
      }}
    >
      <VideoView
        style={styles.media}
        player={expoPlayer}
        contentFit="contain"
        nativeControls={false}
        pointerEvents="none"
      />
      {dim > 0.02 ? (
        <View pointerEvents="none" style={[styles.dim, { opacity: Math.min(0.72, dim) }]} />
      ) : null}
      <View style={styles.gestureLayer} {...stablePan.panHandlers} />
      <YoutubePlayerOverlay
        visible={showControls}
        isPlaying={isPlaying}
        isMuted={isMuted}
        isLoading={isLoading}
        isSeeking={isSeeking}
        position={position}
        duration={duration}
        playbackRate={playbackRate}
        title={title}
        skipHint={showSkipHint}
        scrub={scrubOverlay}
        onPlayPause={handlePlayPause}
        onSkip={handleSkip}
        onMute={handleMuteToggle}
        fullscreen={fullscreen}
        sideHud={fullscreen ? sideHud : null}
        playbackFailed={playbackFailed}
        onFullscreen={onEnterFullscreen}
        onBack={onExitFullscreen}
        onCycleSpeed={handleCycleSpeed}
        onPrevVideo={onPrevVideo}
        onNextVideo={onNextVideo}
        hasPrev={hasPrev}
        hasNext={hasNext}
        onSeekStart={handleSeekStart}
        onSeekRatio={handleSeekRatio}
        onSeekEnd={handleSeekComplete}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: "#000000",
    position: "relative",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  fullscreen: { flex: 1, width: "100%" },
  inline: { width: "100%", aspectRatio: 16 / 9 },
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#000000",
    zIndex: 2,
  },
  media: {
    width: "100%",
    height: "100%",
  },
  gestureLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 5,
  },
});
