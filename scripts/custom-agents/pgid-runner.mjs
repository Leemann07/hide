#!/usr/bin/env node
// 999-style PGID Process Tree Wrapper + OSC 7501 Status Emitter for custom Hide agents
// (poke, muse-planner, pickle).
//
// Usage:
//   node scripts/custom-agents/pgid-runner.mjs --agent poke --timeout-ms 300000 -- <cmd> [args...]
//   node scripts/custom-agents/pgid-runner.mjs --agent pickle --timeout-ms 600000 -- python3 render.py
//
// Behavior:
// - Emits OSC 7501 (`\x1b]7501;app=<agent>:state=working|done|error\x07`) so Hide's
//   `hide-holder` tracks structured agent state natively without recompiling Rust.
// - Launches the child in its own POSIX process group (`detached: true`, PGID == child.pid).
// - On SIGINT/SIGTERM or wall-clock timeout, executes phased `SIGTERM -> grace -> SIGKILL`
//   against `-pgid` and verifies via `/bin/ps` that zero live non-zombie workers remain.

import { execFileSync, spawn } from "node:child_process";

const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_GRACE_MS = 2_500;
const POLL_MS = 50;

function emitOsc7501(agent, state) {
  if (!agent) return;
  const safeAgent = agent.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  if (!safeAgent) return;
  process.stdout.write(`\x1b]7501;app=${safeAgent}:state=${state}\x07`);
}

function listLiveGroupMembers(pgid) {
  if (process.platform === "win32" || !Number.isInteger(pgid) || pgid <= 1) return [];
  try {
    const out = execFileSync("/bin/ps", ["-axo", "pid=,pgid=,stat="], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const members = [];
    for (const line of out.split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 3) continue;
      const pid = Number.parseInt(parts[0], 10);
      const group = Number.parseInt(parts[1], 10);
      if (group === pgid && Number.isInteger(pid) && pid > 1 && !parts[2].startsWith("Z")) {
        members.push(pid);
      }
    }
    return members;
  } catch {
    return [];
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cleanPgid(pgid, graceMs) {
  if (!Number.isInteger(pgid) || pgid <= 1) return;
  const send = (sig) => {
    try {
      process.kill(-pgid, sig);
    } catch {
      try {
        process.kill(pgid, sig);
      } catch {
        // Already gone.
      }
    }
  };
  send("SIGTERM");
  const deadline = Date.now() + graceMs;
  let quiet = 0;
  while (Date.now() < deadline) {
    if (listLiveGroupMembers(pgid).length === 0) {
      quiet += 1;
      if (quiet >= 2) return;
    } else {
      quiet = 0;
    }
    await sleep(POLL_MS);
  }
  const survivors = listLiveGroupMembers(pgid);
  if (survivors.length > 0) {
    send("SIGKILL");
    for (const pid of survivors) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }
}

function parseArgs(argv) {
  let agent = "custom-agent";
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let graceMs = DEFAULT_GRACE_MS;
  let bridge = "";
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "--") {
      i += 1;
      break;
    }
    if (arg === "--agent" && argv[i + 1]) {
      agent = argv[i + 1];
      i += 2;
    } else if (arg === "--timeout-ms" && argv[i + 1]) {
      timeoutMs = Number.parseInt(argv[i + 1], 10) || DEFAULT_TIMEOUT_MS;
      i += 2;
    } else if (arg === "--grace-ms" && argv[i + 1]) {
      graceMs = Number.parseInt(argv[i + 1], 10) || DEFAULT_GRACE_MS;
      i += 2;
    } else if (arg === "--bridge" && argv[i + 1]) {
      bridge = argv[i + 1];
      i += 2;
    } else {
      break;
    }
  }
  const cmd = argv.slice(i);
  if (cmd.length === 0) {
    process.stderr.write("Usage: pgid-runner.mjs --agent <id> [--timeout-ms <ms>] [--bridge moim-openclaw] -- <cmd> [args...]\n");
    process.exit(2);
  }
  return { agent, timeoutMs, graceMs, bridge, cmd };
}

const { agent, timeoutMs, graceMs, bridge, cmd } = parseArgs(process.argv.slice(2));
const env = {
  ...process.env,
  HIDE_CUSTOM_AGENT_ID: agent,
  ...(bridge ? { HIDE_AGENT_BRIDGE: bridge } : {}),
};

emitOsc7501(agent, "working");

const child = spawn(cmd[0], cmd.slice(1), {
  env,
  detached: process.platform !== "win32",
  stdio: "inherit",
});

let cleaning = null;
const abortRun = (reason, exitCode) => {
  if (cleaning) return;
  process.stderr.write(`\n[DECISION] ${agent}: ${reason} — cleaning PGID ${child.pid ?? "none"} (SIGTERM -> SIGKILL)\n`);
  cleaning = cleanPgid(child.pid, graceMs).finally(() => {
    emitOsc7501(agent, "error");
    process.exit(exitCode);
  });
};

const timer = timeoutMs > 0 ? setTimeout(() => abortRun(`timeout after ${timeoutMs}ms`, 124), timeoutMs) : null;

process.on("SIGINT", () => abortRun("received SIGINT", 130));
process.on("SIGTERM", () => abortRun("received SIGTERM", 143));

child.on("error", (error) => {
  if (timer) clearTimeout(timer);
  process.stderr.write(`error: failed to start ${cmd[0]}: ${error.message}\n`);
  emitOsc7501(agent, "error");
  process.exit(127);
});

child.on("close", async (code, signal) => {
  if (timer) clearTimeout(timer);
  if (cleaning) return;
  if (child.pid && listLiveGroupMembers(child.pid).length > 0) {
    await cleanPgid(child.pid, graceMs);
  }
  if (code === 0) {
    emitOsc7501(agent, "done");
    process.exit(0);
  } else {
    emitOsc7501(agent, "error");
    process.exit(code ?? (signal ? 128 : 1));
  }
});
