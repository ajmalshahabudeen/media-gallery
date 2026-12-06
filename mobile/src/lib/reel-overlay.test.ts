import { expect, test } from "bun:test";

test("Reels keeps metadata and controls without the bottom dimming overlay", async () => {
  const source = await Bun.file(
    new URL("../components/preview/ReelItem.tsx", import.meta.url)
  ).text();

  expect(source).not.toContain("bottomGradient");
  expect(source).toContain("style={styles.meta}");
  expect(source).toContain("style={styles.actionRail}");
  expect(source).toContain("<ReelSeekBar");
});

test("Reels uses native expo-video caching without mid-playback replaceAsync hot-swaps", async () => {
  const reelSource = await Bun.file(
    new URL("../components/preview/ReelItem.tsx", import.meta.url)
  ).text();
  const feedSource = await Bun.file(
    new URL("../components/preview/ReelsFeed.tsx", import.meta.url)
  ).text();

  expect(reelSource).toContain("useCaching");
  expect(reelSource).toContain("&full=1");
  expect(reelSource).toContain("toleranceBefore");
  expect(reelSource).toContain("toleranceAfter");
  expect(reelSource).toContain("}, [player]);");
  expect(reelSource).not.toContain("[player, onProgress");
  expect(reelSource).not.toContain("replaceAsync");
  expect(reelSource).not.toContain("ReelCacheManager");
  expect(feedSource).not.toContain("ReelCacheManager");
});

test("ReelItem renders Save bookmark below ArrowUpRight with press and long-press handlers", async () => {
  const reelSource = await Bun.file(
    new URL("../components/preview/ReelItem.tsx", import.meta.url)
  ).text();
  const arrowIdx = reelSource.indexOf("<ArrowUpRight");
  const bookmarkIdx = reelSource.indexOf("<Bookmark");

  expect(arrowIdx).toBeGreaterThan(-1);
  expect(bookmarkIdx).toBeGreaterThan(arrowIdx);
  expect(reelSource).toContain("onPressSave");
  expect(reelSource).toContain("onLongPressSave");
});

test("ReelsFeed keeps top chrome visible on empty/Liked state and provides Go Back + Retry", async () => {
  const feedSource = await Bun.file(
    new URL("../components/preview/ReelsFeed.tsx", import.meta.url)
  ).text();

  expect(feedSource).toContain("showChrome");
  expect(feedSource).toContain("videos.length === 0 || !!error");
  expect(feedSource).toContain("handleGoBack");
  expect(feedSource).toContain("BackHandler.addEventListener");
  expect(feedSource).toContain("styles.emptyActions");
  expect(feedSource).toContain("styles.backBtn");
  expect(feedSource).toContain("Go Back");
});

test("RedgifsSearchModal supports live search across Tags, Creator, and Niches tabs", async () => {
  const modalSource = await Bun.file(
    new URL("../components/RedgifsSearchModal.tsx", import.meta.url)
  ).text();

  expect(modalSource).toContain("mode=niches");
  expect(modalSource).toContain("mode=creators");
  expect(modalSource).toContain("mode=suggest");
  expect(modalSource).toContain("mode=gifs");
  expect(modalSource).toContain("Matching Videos");
  expect(modalSource).toContain("Matching Creators");
  expect(modalSource).toContain("Matching Niches");
  expect(modalSource).toContain("selectedGifId");
});
