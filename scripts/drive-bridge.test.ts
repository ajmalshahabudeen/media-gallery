import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import {
  classifyMediaExtension,
  isDisconnectError,
  parseBridgeTargetPath,
  shouldSkipWalkDirectory,
} from "./drive-bridge-utils";
import {
  appendCappedLog,
  computeRestartBackoffMs,
  shouldResetFailureCounter,
} from "./drive-bridge-supervisor";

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

describe("Drive Bridge Supervisor Helpers", () => {
  it("computes bounded exponential restart backoff capped at 5000ms", () => {
    expect(computeRestartBackoffMs(0)).toBe(500);
    expect(computeRestartBackoffMs(1)).toBe(1000);
    expect(computeRestartBackoffMs(2)).toBe(2000);
    expect(computeRestartBackoffMs(3)).toBe(4000);
    expect(computeRestartBackoffMs(4)).toBe(5000);
    expect(computeRestartBackoffMs(12)).toBe(5000);
  });

  it("resets consecutive failure counter after 30s of healthy uptime", () => {
    const start = 1_000_000;
    expect(shouldResetFailureCounter(start, start + 10_000)).toBe(false);
    expect(shouldResetFailureCounter(start, start + 30_000)).toBe(true);
  });

  it("rotates log files once maxBytes is reached", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-sup-test-"));
    const logPath = path.join(tmpDir, "bridge.log");
    try {
      appendCappedLog(logPath, "1234567890", 10);
      expect(fs.readFileSync(logPath, "utf8")).toBe("1234567890");
      appendCappedLog(logPath, "next", 10);
      expect(fs.readFileSync(logPath, "utf8")).toBe("next");
      expect(fs.readFileSync(`${logPath}.1`, "utf8")).toBe("1234567890");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
