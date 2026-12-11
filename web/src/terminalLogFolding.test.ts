import { describe, expect, it } from "vitest";
import {
  classifyLogLine,
  foldLogLines,
  foldLogText,
  MAX_SCAN_LINES,
  shouldAutoFoldCodeBlock,
  shouldAutoFoldTurnAnswer,
  stripAnsi,
  summarizeFoldSegments,
} from "./terminalLogFolding";

describe("terminalLogFolding", () => {
  it("strips ANSI CSI and OSC escape sequences cleanly", () => {
    const raw = "\x1b[32mCompiling\x1b[0m hide-core v0.1.0\x1b]7501;state=working\x07";
    expect(stripAnsi(raw)).toBe("Compiling hide-core v0.1.0");
  });

  it("classifies decisions, approvals, errors, and build noise accurately", () => {
    expect(classifyLogLine("[DECISION] Adopt with-hide/hide harness")).toBe("decision");
    expect(classifyLogLine("[SSOT] Primary token source is design/tokens.json")).toBe("decision");
    expect(classifyLogLine("Do you want to proceed? [y/N]")).toBe("approval");
    expect(classifyLogLine("권한 승인이 필요합니다. 진행할까요?")).toBe("approval");
    expect(classifyLogLine("error[E0308]: mismatched types")).toBe("error");
    expect(classifyLogLine("npm ERR! code ENOENT")).toBe("error");
    // Zero-error summary lines must NOT be misclassified as errors.
    expect(classifyLogLine("Found 0 errors in 12 files.")).toBe("normal");
    expect(classifyLogLine("Compiling hide-core v0.1.0")).toBe("noise");
    expect(classifyLogLine("Downloading mermaid@12.2.0")).toBe("noise");
  });

  it("respects the 5-line threshold: 4 lines stay plain, 5+ lines collapse", () => {
    const four = ["Compiling a", "Compiling b", "Compiling c", "Compiling d"];
    expect(foldLogLines(four)).toHaveLength(1);
    expect(foldLogLines(four)[0]?.kind).toBe("plain");

    const five = [...four, "Compiling e"];
    const segments = foldLogLines(five);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: "folded", category: "build", lines: five });
  });

  it("splits long logs around [DECISION], [SSOT], errors, and approval prompts", () => {
    const log = [
      "Downloading pkg-a@1.0.0",
      "Downloading pkg-b@1.0.0",
      "Downloading pkg-c@1.0.0",
      "Downloading pkg-d@1.0.0",
      "Downloading pkg-e@1.0.0",
      "[DECISION] Keep localStorage persistence to avoid upstream conflicts",
      "Compiling hide-core v0.1.0",
      "Compiling hided v0.1.0",
      "Compiling hide-holder v0.1.0",
      "Compiling hide-kit v0.1.0",
      "Compiling hide-vt v0.1.0",
      "error[E0425]: cannot find value `x` in this scope",
      "[SSOT] Token contrast contract enforced by scripts/check-token-contrast.mjs",
      "Do you want to proceed? [y/N]",
    ].join("\n");

    const segments = foldLogText(log);
    expect(segments.map((s) => (s.kind === "highlight" ? `highlight:${s.tone}` : `${s.kind}:${s.kind === "folded" ? s.category : ""}`))).toEqual([
      "folded:package",
      "highlight:decision",
      "folded:build",
      "highlight:error",
      "highlight:decision",
      "highlight:approval",
    ]);

    const stats = summarizeFoldSegments(segments);
    expect(stats).toEqual({
      foldedBlocks: 2,
      foldedLines: 10,
      decisions: 2,
      approvals: 1,
      errors: 1,
    });
  });

  it("classifies long git diffs as diff category", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,3 +1,3 @@",
      "-const a = 1;",
      "+const a = 2;",
    ].join("\n");
    const segments = foldLogText(diff);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: "folded", category: "diff" });
    expect(shouldAutoFoldCodeBlock(diff, "diff")).toBe(true);
    expect(shouldAutoFoldTurnAnswer(diff)).toBe(true);
  });

  it("does not auto-fold regular source code blocks", () => {
    const tsCode = [
      "export function add(a: number, b: number) {",
      "  const sum = a + b;",
      "  const doubled = sum * 2;",
      "  const tripled = sum * 3;",
      "  return doubled + tripled;",
      "}",
    ].join("\n");
    expect(shouldAutoFoldCodeBlock(tsCode, "ts")).toBe(false);
    expect(shouldAutoFoldCodeBlock(tsCode, "typescript")).toBe(false);
    expect(shouldAutoFoldCodeBlock(tsCode, null)).toBe(false);
  });

  it("bounds scan size to MAX_SCAN_LINES for M4 Pro memory/FPS safety", () => {
    const huge = Array.from({ length: 2000 }, (_, i) => `Compiling crate-${i} v0.1.0`);
    const segments = foldLogLines(huge);
    expect(segments).toHaveLength(1);
    expect(segments[0]?.lines).toHaveLength(MAX_SCAN_LINES);
  });
});
