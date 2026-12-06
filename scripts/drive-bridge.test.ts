import { describe, expect, it } from "bun:test";
import {
  classifyMediaExtension,
  isDisconnectError,
  parseBridgeTargetPath,
  shouldSkipWalkDirectory,
} from "./drive-bridge-utils";

describe("Drive Bridge Path Validation", () => {
  it("normalizes native Windows paths across forward and backward slashes", () => {
    const res = parseBridgeTargetPath("f:/1/grok/video.mp4");
    expect(res).toEqual({
      ok: true,
      driveLetter: "F",
      driveRoot: "F:\\",
      resolvedPath: "F:\\1\\grok\\video.mp4",
    });

    const rootOnly = parseBridgeTargetPath("F:\\");
    expect(rootOnly).toEqual({
      ok: true,
      driveLetter: "F",
      driveRoot: "F:\\",
      resolvedPath: "F:\\",
    });
  });

  it("translates legacy container /host_drives and /mnt paths to Windows drives", () => {
    expect(parseBridgeTargetPath("/host_drives/f/1/Insta")).toEqual({
      ok: true,
      driveLetter: "F",
      driveRoot: "F:\\",
      resolvedPath: "F:\\1\\Insta",
    });

    expect(parseBridgeTargetPath("/mnt/d/Movies/demo.mkv")).toEqual({
      ok: true,
      driveLetter: "D",
      driveRoot: "D:\\",
      resolvedPath: "D:\\Movies\\demo.mkv",
    });

    expect(parseBridgeTargetPath("/run/desktop/mnt/host/c/Users")).toEqual({
      ok: true,
      driveLetter: "C",
      driveRoot: "C:\\",
      resolvedPath: "C:\\Users",
    });
  });

  it("rejects traversal, null bytes, UNC paths, and non-drive paths", () => {
    expect(parseBridgeTargetPath("F:\\1\\..\\Windows").ok).toBe(false);
    expect(parseBridgeTargetPath("F:\\1\0bad").ok).toBe(false);
    expect(parseBridgeTargetPath("\\\\server\\share\\file.mp4").ok).toBe(false);
    expect(parseBridgeTargetPath("/host_media/foo").ok).toBe(false);
  });
});

describe("Drive Bridge Helpers", () => {
  it("classifies media extensions and skips ignored directories", () => {
    expect(classifyMediaExtension(".MP4")).toBe("video");
    expect(classifyMediaExtension(".webp")).toBe("image");
    expect(classifyMediaExtension(".mp3")).toBe("audio");
    expect(classifyMediaExtension(".txt")).toBe("other");

    expect(shouldSkipWalkDirectory("node_modules")).toBe(true);
    expect(shouldSkipWalkDirectory("$RECYCLE.BIN")).toBe(true);
    expect(shouldSkipWalkDirectory(".git")).toBe(true);
    expect(shouldSkipWalkDirectory("grok")).toBe(false);
  });

  it("detects hardware and volume disconnect errors", () => {
    expect(isDisconnectError({ code: "ENODEV" })).toBe(true);
    expect(isDisconnectError({ code: "EIO" })).toBe(true);
    expect(isDisconnectError({ code: "ETIMEDOUT" })).toBe(true);
    expect(isDisconnectError({ code: "ENOENT" })).toBe(false);
    expect(isDisconnectError(null)).toBe(false);
  });
});
