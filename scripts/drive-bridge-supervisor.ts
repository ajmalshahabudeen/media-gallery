#!/usr/bin/env bun
/**
 * Watchdog supervisor for scripts/drive-bridge.ts.
 *
 * Keeps the Windows Host Drive Bridge alive across unexpected exits, socket errors,
 * hangs, and Windows sleep/resume cycles by polling /health via direct loopback HTTP,
 * rotating logs, and restarting drive-bridge.ts with bounded backoff.
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_HOST_BRIDGE_PORT,
  loadEnvFileDefaults,
} from "./drive-bridge-utils";

const HEALTH_POLL_INTERVAL_MS = 10_000;
const HEALTH_TIMEOUT_MS = 2_500;
const UNHEALTHY_THRESHOLD = 3;
const SLEEP_JUMP_THRESHOLD_MS = 30_000;
const HEALTHY_RESET_UPTIME_MS = 30_000;
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const STARTUP_GRACE_MS = 3_000;

export interface BridgeHealthResponse {
  ok: boolean;
  pid?: number;
  supervised?: boolean;
}

/**
 * Compute bounded restart backoff (500ms -> 1s -> 2s -> 4s -> 5s cap).
 */
export function computeRestartBackoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 500;
  return Math.min(5000, 500 * Math.pow(2, Math.min(consecutiveFailures, 4)));
}

/**
 * Determine whether the restart failure counter should reset based on child uptime.
 */
export function shouldResetFailureCounter(startedAtMs: number, nowMs = Date.now()): boolean {
  return nowMs - startedAtMs >= HEALTHY_RESET_UPTIME_MS;
}

/**
 * Append a log chunk while rotating the file once it exceeds maxBytes.
 */
export function appendCappedLog(filePath: string, chunk: string | Uint8Array, maxBytes = MAX_LOG_BYTES): void {
  try {
    if (fs.existsSync(filePath)) {
      const st = fs.statSync(filePath);
      if (st.size >= maxBytes) {
        const backupPath = `${filePath}.1`;
        if (fs.existsSync(backupPath)) {
          fs.rmSync(backupPath, { force: true });
        }
        fs.renameSync(filePath, backupPath);
      }
    }
    fs.appendFileSync(filePath, chunk);
  } catch {
    // Best-effort log append should never crash the supervisor
  }
}

function logLine(logFile: string, message: string): void {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  appendCappedLog(logFile, line);
}

function probeBridgeHealth(port: number, timeoutMs = HEALTH_TIMEOUT_MS): Promise<BridgeHealthResponse | null> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/health",
        method: "GET",
        headers: { Connection: "close" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as BridgeHealthResponse;
            resolve(res.statusCode === 200 && parsed?.ok ? parsed : null);
          } catch {
            resolve(null);
          }
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function tryKillPid(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // Ignore if already exited
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSupervisor(): Promise<void> {
  loadEnvFileDefaults(path.resolve(process.cwd(), ".env"));

  // Never let proxy variables intercept direct 127.0.0.1 health checks or child requests
  delete process.env.HTTP_PROXY;
  delete process.env.HTTPS_PROXY;
  delete process.env.http_proxy;
  delete process.env.https_proxy;
  process.env.NO_PROXY = "127.0.0.1,localhost";

  const bridgePort = Number(process.env.HOST_BRIDGE_PORT || DEFAULT_HOST_BRIDGE_PORT);
  const dataDir =
    process.env.HOST_BRIDGE_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || os.tmpdir(), "MediaGallery");
  const logFile = path.join(dataDir, "drive-bridge.log");
  const errLogFile = path.join(dataDir, "drive-bridge.log.err");
  const supervisorLogFile = path.join(dataDir, "drive-bridge-supervisor.log");
  const childPidFile = path.join(dataDir, "drive-bridge.pid");
  const supervisorPidFile = path.join(dataDir, "drive-bridge-supervisor.pid");
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const bridgeScript = path.join(scriptDir, "drive-bridge.ts");

  fs.mkdirSync(dataDir, { recursive: true });

  // Avoid duplicate live supervisors unless port is unhealthy
  try {
    if (fs.existsSync(supervisorPidFile)) {
      const existingSupPid = Number(fs.readFileSync(supervisorPidFile, "utf8").trim());
      if (existingSupPid && existingSupPid !== process.pid && isPidAlive(existingSupPid)) {
        const health = await probeBridgeHealth(bridgePort, 1500);
        if (health?.ok && health.supervised) {
          logLine(supervisorLogFile, `[Supervisor] Active supervised bridge already running (supPid=${existingSupPid}); exiting duplicate.`);
          process.exit(0);
        }
        tryKillPid(existingSupPid);
        await sleep(300);
      }
    }
  } catch {
    // Proceed cleanly
  }

  // Clear any wedged non-supervised bridge process holding our PID file if /health is down
  try {
    if (fs.existsSync(childPidFile)) {
      const oldChildPid = Number(fs.readFileSync(childPidFile, "utf8").trim());
      if (oldChildPid && isPidAlive(oldChildPid)) {
        const health = await probeBridgeHealth(bridgePort, 1500);
        if (!health?.ok || !health.supervised) {
          logLine(supervisorLogFile, `[Supervisor] Stopping previous bridge PID ${oldChildPid} before supervised start.`);
          tryKillPid(oldChildPid);
          await sleep(400);
        }
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  fs.writeFileSync(supervisorPidFile, `${process.pid}\n`, "ascii");
  logLine(supervisorLogFile, `[Supervisor] Started (PID ${process.pid}) watching port ${bridgePort}`);

  let shuttingDown = false;
  let activeChild: ChildProcess | null = null;
  let consecutiveRestartFailures = 0;

  const cleanupAndExit = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logLine(supervisorLogFile, `[Supervisor] Received ${signal}; stopping bridge child...`);
    if (activeChild) {
      try {
        activeChild.kill();
      } catch {
        // Ignore
      }
    }
    try {
      if (fs.existsSync(supervisorPidFile)) {
        const pidText = fs.readFileSync(supervisorPidFile, "utf8").trim();
        if (Number(pidText) === process.pid) {
          fs.rmSync(supervisorPidFile, { force: true });
        }
      }
    } catch {
      // Ignore
    }
    process.exit(0);
  };

  process.on("SIGINT", () => cleanupAndExit("SIGINT"));
  process.on("SIGTERM", () => cleanupAndExit("SIGTERM"));
  process.on("SIGBREAK", () => cleanupAndExit("SIGBREAK"));
  process.on("uncaughtException", (err) => {
    logLine(supervisorLogFile, `[Supervisor] Uncaught exception: ${err.stack || err.message}`);
  });
  process.on("unhandledRejection", (reason) => {
    logLine(supervisorLogFile, `[Supervisor] Unhandled rejection: ${String(reason)}`);
  });

  while (!shuttingDown) {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOST_BRIDGE_SUPERVISED: "1",
      NO_PROXY: "127.0.0.1,localhost",
    };
    delete childEnv.HTTP_PROXY;
    delete childEnv.HTTPS_PROXY;
    delete childEnv.http_proxy;
    delete childEnv.https_proxy;

    const childStartedAt = Date.now();
    const child = spawn(process.execPath, ["run", bridgeScript], {
      cwd: repoRoot,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    activeChild = child;

    if (child.pid) {
      try {
        fs.writeFileSync(childPidFile, `${child.pid}\n`, "ascii");
      } catch {
        // Non-fatal
      }
    }
    logLine(supervisorLogFile, `[Supervisor] Spawned drive-bridge.ts (PID ${child.pid ?? "unknown"})`);

    child.stdout?.on("data", (chunk: Buffer | string) => {
      appendCappedLog(logFile, typeof chunk === "string" ? chunk : new Uint8Array(chunk));
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      appendCappedLog(errLogFile, typeof chunk === "string" ? chunk : new Uint8Array(chunk));
    });

    let childExited = false;
    let unhealthyCount = 0;
    let lastTickAt = Date.now();

    const exitPromise = new Promise<number>((resolve) => {
      child.once("exit", (code) => {
        childExited = true;
        resolve(code ?? -1);
      });
      child.once("error", (err) => {
        logLine(supervisorLogFile, `[Supervisor] Child process error: ${err.message}`);
        childExited = true;
        resolve(-1);
      });
    });

    while (!shuttingDown && !childExited) {
      await Promise.race([exitPromise, sleep(HEALTH_POLL_INTERVAL_MS)]);
      if (shuttingDown || childExited) break;

      const now = Date.now();
      const tickDelta = now - lastTickAt;
      lastTickAt = now;

      if (tickDelta > SLEEP_JUMP_THRESHOLD_MS) {
        logLine(
          supervisorLogFile,
          `[Supervisor] Detected system sleep/resume or clock jump (${Math.round(tickDelta / 1000)}s); checking bridge health...`
        );
      }

      if (now - childStartedAt < STARTUP_GRACE_MS) {
        continue;
      }

      const health = await probeBridgeHealth(bridgePort);
      if (health?.ok) {
        unhealthyCount = 0;
        if (shouldResetFailureCounter(childStartedAt, now)) {
          consecutiveRestartFailures = 0;
        }
      } else {
        unhealthyCount += 1;
        logLine(
          supervisorLogFile,
          `[Supervisor] Bridge /health check failed (${unhealthyCount}/${UNHEALTHY_THRESHOLD}) for PID ${child.pid}`
        );
        if (unhealthyCount >= UNHEALTHY_THRESHOLD) {
          logLine(
            supervisorLogFile,
            `[Supervisor] Bridge PID ${child.pid} unresponsive; terminating and restarting...`
          );
          try {
            child.kill("SIGTERM");
          } catch {
            // Ignore
          }
          break;
        }
      }
    }

    let exitCode = await Promise.race([exitPromise, sleep(1500).then(() => -1)]);
    if (!childExited) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore
      }
      exitCode = await Promise.race([exitPromise, sleep(500).then(() => -1)]);
    }
    activeChild = null;

    if (shuttingDown) break;

    if (shouldResetFailureCounter(childStartedAt)) {
      consecutiveRestartFailures = 0;
    } else {
      consecutiveRestartFailures += 1;
    }

    const backoffMs = computeRestartBackoffMs(consecutiveRestartFailures);
    logLine(
      supervisorLogFile,
      `[Supervisor] drive-bridge.ts exited (code=${exitCode}). Restarting in ${backoffMs}ms...`
    );
    await sleep(backoffMs);
  }
}

const currentScriptPath = path.resolve(fileURLToPath(import.meta.url));
const entryScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entryScriptPath === currentScriptPath) {
  void runSupervisor();
}
