import { describe, expect, it } from "vitest";
import { assertSafePgid, listLiveGroupMembers, runSupervisedProcessGroup, terminateProcessGroup } from "./processTreeCleaner";

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("processTreeCleaner (999-style PGID teardown)", () => {
  it("refuses unsafe PGID values (<= 1) to prevent kill(0)/kill(-1) disasters", async () => {
    expect(() => assertSafePgid(0)).toThrow(RangeError);
    expect(() => assertSafePgid(-1)).toThrow(RangeError);
    expect(() => assertSafePgid(1)).toThrow(RangeError);
    await expect(terminateProcessGroup(0)).rejects.toThrow(RangeError);
  });

  it("cleans both leader and background grandchild on AbortSignal cancel", async () => {
    const controller = new AbortController();
    const runPromise = runSupervisedProcessGroup({
      file: "/bin/sh",
      args: ["-c", "sleep 60 & echo CHILD:$!; wait"],
      graceMs: 150,
      signal: controller.signal,
    });

    // Wait briefly for the subshell to spawn its grandchild `sleep 60`.
    await new Promise((resolve) => setTimeout(resolve, 150));
    controller.abort();

    const result = await runPromise;
    expect(result.aborted).toBe(true);
    expect(result.cleanReport?.unconfirmedPids).toEqual([]);

    const match = /CHILD:(\d+)/.exec(result.stdout);
    expect(match).not.toBeNull();
    const grandchildPid = Number.parseInt(match![1]!, 10);
    expect(isAlive(grandchildPid)).toBe(false);
    if (result.pid) {
      expect(listLiveGroupMembers(result.pid)).toEqual([]);
    }
  });

  it("escalates SIGTERM -> SIGKILL when a timed-out process traps SIGTERM", async () => {
    const result = await runSupervisedProcessGroup({
      file: "/bin/sh",
      args: ["-c", "trap '' TERM; sleep 60 & echo CHILD:$!; wait"],
      timeoutMs: 150,
      graceMs: 120,
    });

    expect(result.timedOut).toBe(true);
    expect(result.cleanReport?.escalatedToSigkill).toBe(true);
    expect(result.cleanReport?.unconfirmedPids).toEqual([]);

    const match = /CHILD:(\d+)/.exec(result.stdout);
    expect(match).not.toBeNull();
    const grandchildPid = Number.parseInt(match![1]!, 10);
    expect(isAlive(grandchildPid)).toBe(false);
  });
});
