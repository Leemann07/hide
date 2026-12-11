// 999-style OS-level Process Group (PGID) Tree Cleaner for macOS/POSIX.
//
// Prevents orphaned background workers (e.g., FFmpeg/MPS renders in Pickle,
// bridge subprocesses in Poke, or subshells in Muse Planner) when an agent run
// is cancelled via AbortSignal or hits a wall-clock timeout:
// 1. Spawns the target process in its own detached PGID (`detached: true`).
// 2. On cancel/timeout, sends `SIGTERM` to `-pgid` and polls `ps` (ignoring
//    already-dead `Z*` zombies so zombies never stall teardown).
// 3. Escalates any surviving members to `SIGKILL` on `-pgid` and individual
//    survivor PIDs, requiring two consecutive quiet scans before declaring clean.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";

export const DEFAULT_GRACE_MS = 2_500;
export const DEFAULT_POLL_MS = 50;
export const DEFAULT_KILL_VERIFY_MS = 1_500;
export const MAX_OUTPUT_BYTES = 256 * 1024;

export type ProcessTreeCleanReport = {
  pgid: number;
  escalatedToSigkill: boolean;
  /** PIDs still alive after SIGKILL verification, if any. */
  unconfirmedPids: number[];
};

export type SupervisedRunOptions = {
  file: string;
  args?: readonly string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  graceMs?: number;
  signal?: AbortSignal;
};

export type SupervisedRunResult = {
  pid: number | null;
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  cleanReport: ProcessTreeCleanReport | null;
  spawnError: string | null;
};

/** Guards against fatal POSIX `kill(0, ...)` or `kill(-1, ...)` blasts. */
export function assertSafePgid(pgid: number): void {
  if (!Number.isInteger(pgid) || pgid <= 1 || pgid > 0x7fffffff) {
    throw new RangeError(`unsafe pgid ${pgid}: must be an integer > 1`);
  }
}

/**
 * Lists live (non-zombie) PIDs currently belonging to `pgid` on macOS/POSIX.
 * Zombies (`Z*` in `stat`) are excluded because `kill(pid, 0)` still answers 0
 * for unreaped zombies on macOS.
 */
export function listLiveGroupMembers(pgid: number): number[] {
  assertSafePgid(pgid);
  if (process.platform === "win32") return [];
  try {
    const out = execFileSync("/bin/ps", ["-axo", "pid=,pgid=,stat="], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const members: number[] = [];
    for (const line of out.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 3) continue;
      const pid = Number.parseInt(parts[0]!, 10);
      const group = Number.parseInt(parts[1]!, 10);
      const stat = parts[2]!;
      if (group === pgid && Number.isInteger(pid) && pid > 1 && !stat.startsWith("Z")) {
        members.push(pid);
      }
    }
    return members;
  } catch {
    return [];
  }
}

function signalProcessGroup(pgid: number, signal: NodeJS.Signals): boolean {
  assertSafePgid(pgid);
  try {
    process.kill(-pgid, signal);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // ESRCH means every member in the process group has already exited.
    if (code === "ESRCH") return false;
    // Fallback to signaling the leader directly if EPERM occurs on zombie-only groups.
    try {
      process.kill(pgid, signal);
      return true;
    } catch {
      return false;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitQuiet(pgid: number, deadlineMs: number, pollMs: number): Promise<number[]> {
  let quietStreak = 0;
  let lastSeen: number[] = [];
  while (Date.now() < deadlineMs) {
    lastSeen = listLiveGroupMembers(pgid);
    if (lastSeen.length === 0) {
      quietStreak += 1;
      if (quietStreak >= 2) return [];
    } else {
      quietStreak = 0;
    }
    await sleep(pollMs);
  }
  return listLiveGroupMembers(pgid);
}

/**
 * Terminates an entire POSIX process group with 999-style phased escalation:
 * `SIGTERM` -> grace wait -> `SIGKILL` (group + surviving members) -> quiet verification.
 */
export async function terminateProcessGroup(
  pgid: number,
  options: { graceMs?: number; pollMs?: number; killVerifyMs?: number } = {},
): Promise<ProcessTreeCleanReport> {
  assertSafePgid(pgid);
  const graceMs = Math.max(20, options.graceMs ?? DEFAULT_GRACE_MS);
  const pollMs = Math.max(10, options.pollMs ?? DEFAULT_POLL_MS);
  const killVerifyMs = Math.max(50, options.killVerifyMs ?? DEFAULT_KILL_VERIFY_MS);

  if (process.platform === "win32") {
    try {
      process.kill(pgid, "SIGTERM");
    } catch {
      // Already exited.
    }
    return { pgid, escalatedToSigkill: false, unconfirmedPids: [] };
  }

  const aliveOnTerm = signalProcessGroup(pgid, "SIGTERM");
  if (!aliveOnTerm && listLiveGroupMembers(pgid).length === 0) {
    return { pgid, escalatedToSigkill: false, unconfirmedPids: [] };
  }

  const afterGrace = await waitQuiet(pgid, Date.now() + graceMs, pollMs);
  if (afterGrace.length === 0) {
    return { pgid, escalatedToSigkill: false, unconfirmedPids: [] };
  }

  signalProcessGroup(pgid, "SIGKILL");
  for (const pid of afterGrace) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Member already exited.
    }
  }
  const survivors = await waitQuiet(pgid, Date.now() + killVerifyMs, pollMs);
  return { pgid, escalatedToSigkill: true, unconfirmedPids: survivors };
}

/**
 * Runs a command inside its own detached PGID (`detached: true`) with wall-clock
 * timeout and AbortSignal cancellation. Always cleans the full PGID tree when
 * aborted, timed out, or exiting with lingering background descendants.
 */
export function runSupervisedProcessGroup(options: SupervisedRunOptions): Promise<SupervisedRunResult> {
  return new Promise((resolve) => {
    const child: ChildProcess = spawn(options.file, options.args ?? [], {
      cwd: options.cwd,
      env: options.env,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let cleaning: Promise<ProcessTreeCleanReport | null> | null = null;

    const append = (current: string, chunk: Buffer) =>
      current.length < MAX_OUTPUT_BYTES ? current + chunk.toString("utf8") : current;

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });

    const triggerClean = () => {
      if (cleaning) return cleaning;
      const pid = child.pid;
      if (pid === undefined || pid <= 1) {
        cleaning = Promise.resolve(null);
        return cleaning;
      }
      cleaning = terminateProcessGroup(pid, { graceMs: options.graceMs });
      return cleaning;
    };

    const onAbort = () => {
      aborted = true;
      void triggerClean();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        aborted = true;
        queueMicrotask(() => void triggerClean());
      } else {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    const timer =
      options.timeoutMs !== undefined && options.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            void triggerClean();
          }, options.timeoutMs)
        : null;

    const finish = async (code: number | null, signal: NodeJS.Signals | null, spawnError: string | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      // Even after the leader exits, sweep any orphaned descendants left in its PGID.
      const pid = child.pid ?? null;
      let cleanReport: ProcessTreeCleanReport | null = null;
      if (cleaning) {
        cleanReport = await cleaning;
      } else if (pid !== null && pid > 1 && process.platform !== "win32" && listLiveGroupMembers(pid).length > 0) {
        cleanReport = await terminateProcessGroup(pid, { graceMs: options.graceMs });
      }
      resolve({
        pid,
        code,
        signal,
        stdout,
        stderr,
        timedOut,
        aborted,
        cleanReport,
        spawnError,
      });
    };

    child.once("error", (error) => {
      if (child.pid !== undefined) return;
      void finish(null, null, error.message);
    });
    child.once("close", (code, signal) => {
      void finish(code, signal, null);
    });
  });
}
