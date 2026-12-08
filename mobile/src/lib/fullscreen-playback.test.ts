import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = {
  type: string;
  props: Record<string, any> | null;
  children: (Element | null | false)[];
};
const createElement = (type: string, props: Element["props"], ...children: Element["children"]) =>
  ({ type, props, children });

function loadComponent(file: string, modules: Record<string, unknown>) {
  const source = readFileSync(new URL(`../components/preview/${file}.tsx`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  });
  const exports: Record<string, (props: unknown) => Element> = {};
  runInNewContext(outputText, {
    exports, require: (name: string) => {
      if (!(name in modules)) throw new Error(`Unexpected import ${name}`);
      return modules[name];
    },
    setTimeout: () => 1, clearTimeout() {},
  });
  return exports[file];
}

// Execute the real component with native rendering/navigation replaced by a
// small lifecycle harness. No device or React Native runtime is needed.
function mountPlayer(fullscreen = false) {
  const enter = mock(() => {});
  const exit = mock(() => {});
  const focusEffects: Array<() => void | (() => void)> = [];
  const effects: Array<() => void | (() => void)> = [];
  const listeners = new Map<string, (event: { isPlaying: boolean }) => void>();
  const player = {
    playing: false, muted: false, currentTime: 12, duration: 100,
    play() { this.playing = true; },
    pause() { this.playing = false; },
    addListener(name: string, callback: (event: { isPlaying: boolean }) => void) {
      listeners.set(name, callback);
      return { remove() { listeners.delete(name); } };
    },
  };
  const react = {
    useState: (value: unknown) => [value, () => {}],
    useRef: (value: unknown) => ({ current: value }),
    useCallback: (callback: unknown) => callback,
    useEffect: (effect: () => void) => effects.push(effect),
    createElement,
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      View: "View", StyleSheet: { create: (styles: unknown) => styles },
      useWindowDimensions: () => ({ width: 400, height: 800 }),
      PanResponder: { create: () => ({ panHandlers: {} }) },
    },
    "expo-router": {
      useFocusEffect: (effect: () => void) => focusEffects.push(effect),
    },
    "expo-screen-orientation": { unlockAsync: async () => {} },
    "expo-video": { useVideoPlayer: (_uri: string, setup: (p: typeof player) => void) => { setup(player); return player; }, VideoView: "VideoView" },
    "./youtube-player-overlay": { YoutubePlayerOverlay: "Overlay", nextPlaybackRate: () => 1 },
  };
  const view = loadComponent("VideoPlayerView", modules)({
    uri: "video-a", fullscreen, onEnterFullscreen: enter, onExitFullscreen: exit,
  });
  const overlay = view.children.find((el): el is Element => !!el && el.type === "Overlay")!.props!;
  return { player, focusEffects, effects, listeners, overlay, enter, exit };
}

// React preserves a native surface when every ancestor keeps its type, key and
// sibling position. Exercise the modal's real controls and check that path.
function findPlayer(root: Element, path = ""): { path: string; props: NonNullable<Element["props"]> } | undefined {
  const here = `${path}/${root.type}:${root.props?.key ?? ""}`;
  if (root.type === "Player") return { path: here, props: root.props! };
  for (const [index, child] of root.children.entries()) {
    if (!child || typeof child !== "object") continue;
    const match = findPlayer(child, `${here}/${index}`);
    if (match) return match;
  }
}

test("4K preview, fullscreen, playlist changes and Android Back share the mounted player", () => {
  const files = ["2160p.mp4", "720p.mp4"].map((path) => ({ type: "video", path, name: path }));
  const state: unknown[] = [];
  let slot = 0;
  const view = loadComponent("FilePreviewModal", {
    react: {
      createElement,
      useState: (initial: unknown) => {
        const index = slot++;
        if (index >= state.length) state[index] = initial;
        return [state[index], (value: unknown) => { state[index] = value; }];
      },
      useRef: (value: unknown) => ({ current: value }),
      useEffect() {},
      useMemo: (fn: () => unknown) => fn(),
      useCallback: (fn: unknown) => fn,
    },
    "react-native": { View: "View", Modal: "Modal", Dimensions: { get: () => ({ width: 400 }) }, StyleSheet: { create: (s: unknown) => s } },
    "react-native-reanimated": { View: "AnimatedView" },
    "lucide-react-native": {},
    "../../store/useMobileStore": { useMobileStore: () => ({ files, favorites: [], serverUrl: "https://test.invalid" }) },
    "../../lib/api": { resolveMediaFileUrl: (url: string, item: { path: string }) => `${url}/${item.path}` },
    "./VideoPlayerView": { VideoPlayerView: "Player" },
    "./AudioPlayerView": {}, "./ImageViewerView": {},
    "./useDragToClose": { useDragToClose: () => ({}) },
    "expo-status-bar": {}, "react-native-safe-area-context": { SafeAreaProvider: "SafeAreaProvider" },
  });
  const close = mock(() => {});
  const render = () => {
    slot = 0;
    const modal = view({ file: files[0], playlist: files, onClose: close });
    return { modal, player: findPlayer(modal)! };
  };

  const inline = render().player;
  expect(inline.props.fullscreen).toBe(false);
  inline.props.onEnterFullscreen();
  const full = render().player;
  expect(full.props.fullscreen).toBe(true);
  expect(full.props.uri).toBe(inline.props.uri);
  expect(full.path).toBe(inline.path);

  full.props.onNextVideo();
  const next = render();
  expect(next.player.props.uri).toEndWith("/720p.mp4");
  expect(next.player.props.fullscreen).toBe(true);
  expect(next.player.path).toBe(inline.path);
  next.modal.props!.onRequestClose();
  const back = render();
  expect(back.player.props.fullscreen).toBe(false);
  expect(back.player.props.uri).toBe(next.player.props.uri);
  expect(back.player.path).toBe(inline.path);
  expect(close).not.toHaveBeenCalled();
  back.modal.props!.onRequestClose();
  expect(close).toHaveBeenCalledTimes(1);
});

describe("inline/fullscreen playback ownership", () => {
  test.each([false, true])("toggling fullscreen leaves the active video at its current position (fullscreen=%p)", (fullscreen) => {
    const { player, focusEffects, overlay, enter, exit } = mountPlayer(fullscreen);
    focusEffects[0]();
    player.currentTime = 42;
    player.muted = true;
    if (fullscreen) overlay.onBack();
    else overlay.onFullscreen();
    expect(fullscreen ? exit : enter).toHaveBeenCalledTimes(1);
    expect(player.currentTime).toBe(42);
    expect(player.muted).toBe(true);
    expect(player.playing).toBe(true);
  });

  test("inline playback starts on focus and stops on blur", () => {
    const { player, focusEffects } = mountPlayer();
    expect(focusEffects.length).toBe(1);
    const blur = focusEffects[0]();
    expect(player.playing).toBe(true);
    if (typeof blur === "function") blur();
    expect(player.playing).toBe(false);
  });

  test("a late native playing event is stopped after the inline screen blurs", () => {
    const { player, focusEffects, effects, listeners } = mountPlayer();
    for (const effect of effects) effect();
    const blur = focusEffects[0]();
    if (typeof blur === "function") blur();
    player.playing = true;
    listeners.get("playingChange")?.({ isPlaying: true });
    expect(player.playing).toBe(false);
  });
});
