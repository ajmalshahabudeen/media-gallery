import { expect, test } from "bun:test";
import {
  isAllowedRedgifsMediaUrl,
  parseProvidersJson,
  resolveEffectiveAdultStatus,
  sanitizeProvidersUpdate,
} from "./adult-policy-shared";

test("parseProvidersJson falls back cleanly on empty or invalid JSON", () => {
  expect(parseProvidersJson(null)).toEqual({ redgifs: { enabled: false } });
  expect(parseProvidersJson("{bad json")).toEqual({ redgifs: { enabled: false } });
  expect(parseProvidersJson('{"redgifs":{"enabled":true},"unknown":{"enabled":true}}')).toEqual({
    redgifs: { enabled: true },
  });
});

test("sanitizeProvidersUpdate ignores unknown provider keys", () => {
  const next = sanitizeProvidersUpdate(
    { redgifs: { enabled: false } },
    { redgifs: true, bogus: true }
  );
  expect(next).toEqual({ redgifs: { enabled: true } });
});

test("resolveEffectiveAdultStatus enforces strict master toggle and user blocks", () => {
  const masterOff = resolveEffectiveAdultStatus({
    globalEnabled: false,
    providers: { redgifs: { enabled: true } },
    userOverride: "allowed",
  });
  expect(masterOff.effectiveAllowed).toBe(false);
  expect(masterOff.allowedProviderIds).toEqual([]);

  const userBlocked = resolveEffectiveAdultStatus({
    globalEnabled: true,
    providers: { redgifs: { enabled: true } },
    userOverride: "blocked",
  });
  expect(userBlocked.effectiveAllowed).toBe(false);
  expect(userBlocked.allowedProviderIds).toEqual([]);

  const permitted = resolveEffectiveAdultStatus({
    globalEnabled: true,
    providers: { redgifs: { enabled: true } },
    userOverride: "inherit",
  });
  expect(permitted.effectiveAllowed).toBe(true);
  expect(permitted.allowedProviderIds).toEqual(["redgifs"]);
});

test("isAllowedRedgifsMediaUrl blocks SSRF hosts and insecure schemes", () => {
  expect(isAllowedRedgifsMediaUrl("https://thumbs4.redgifs.com/Clip.mp4")).toBe(true);
  expect(isAllowedRedgifsMediaUrl("https://api.redgifs.com/v2/gifs/abc/files/abc.mp4")).toBe(
    true
  );
  expect(isAllowedRedgifsMediaUrl("http://thumbs4.redgifs.com/Clip.mp4")).toBe(false);
  expect(isAllowedRedgifsMediaUrl("https://127.0.0.1:8080/secret")).toBe(false);
  expect(isAllowedRedgifsMediaUrl("https://evil-redgifs.com/clip.mp4")).toBe(false);
  expect(isAllowedRedgifsMediaUrl("not-a-url")).toBe(false);
});
