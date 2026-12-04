import { expect, test } from "bun:test";
import {
  filterVisibleMediaByAdultPolicy,
  getVisibleReelProviders,
  resolveSourceAfterPolicyChange,
  type AdultPolicyStatus,
} from "./reel-providers";

const policyEnabled: AdultPolicyStatus = {
  globalEnabled: true,
  userOverride: "inherit",
  effectiveAllowed: true,
  providers: [{ id: "redgifs", label: "RedGifs", enabled: true }],
  allowedProviderIds: ["redgifs"],
};

const policyDisabled: AdultPolicyStatus = {
  globalEnabled: false,
  userOverride: "inherit",
  effectiveAllowed: false,
  providers: [{ id: "redgifs", label: "RedGifs", enabled: false }],
  allowedProviderIds: [],
};

test("getVisibleReelProviders hides RedGifs until Admin, Adult Content, and RedGifs are all ON", () => {
  expect(
    getVisibleReelProviders({
      adultPolicy: policyDisabled,
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: true },
    }).map((p) => p.id)
  ).toEqual(["local"]);

  expect(
    getVisibleReelProviders({
      adultPolicy: policyEnabled,
      adultContentEnabled: false,
      enabledAdultProviders: { redgifs: true },
    }).map((p) => p.id)
  ).toEqual(["local"]);

  expect(
    getVisibleReelProviders({
      adultPolicy: policyEnabled,
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: false },
    }).map((p) => p.id)
  ).toEqual(["local"]);

  expect(
    getVisibleReelProviders({
      adultPolicy: policyEnabled,
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: true },
    }).map((p) => p.id)
  ).toEqual(["local", "redgifs"]);
});

test("resolveSourceAfterPolicyChange resets back to local Reels when RedGifs is disabled", () => {
  expect(
    resolveSourceAfterPolicyChange("redgifs", {
      adultPolicy: policyEnabled,
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: true },
    })
  ).toBe("redgifs");

  expect(
    resolveSourceAfterPolicyChange("redgifs", {
      adultPolicy: policyDisabled,
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: true },
    })
  ).toBe("local");

  expect(
    resolveSourceAfterPolicyChange("redgifs", {
      adultPolicy: policyEnabled,
      adultContentEnabled: false,
      enabledAdultProviders: { redgifs: true },
    })
  ).toBe("local");
});

test("filterVisibleMediaByAdultPolicy strips adult items when disabled", () => {
  const mixed = [
    { path: "/videos/home.mp4", source: "local", isAdult: false },
    { path: "redgifs://gif/abc", source: "redgifs", provider: "redgifs", isAdult: true },
  ];

  expect(
    filterVisibleMediaByAdultPolicy(mixed, {
      adultPolicy: policyEnabled,
      adultContentEnabled: false,
      enabledAdultProviders: { redgifs: true },
    })
  ).toEqual([{ path: "/videos/home.mp4", source: "local", isAdult: false }]);

  expect(
    filterVisibleMediaByAdultPolicy(mixed, {
      adultPolicy: policyEnabled,
      adultContentEnabled: true,
      enabledAdultProviders: { redgifs: true },
    }).length
  ).toBe(2);
});
