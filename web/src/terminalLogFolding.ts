// Lightweight, linear-time smart log folding for terminal output, CodeBlock
// raw logs, and turn card streams.
//
// Performance contract (M4 Pro / 60fps xterm):
// - Zero catastrophic-backtracking regexes; single-pass O(n) line scan.
// - Hard caps (`MAX_SCAN_LINES`, `MAX_LINE_LENGTH`) bound memory & CPU even on
//   multi-megabyte cargo/npm/pip build floods.
// - Never mutates live xterm.js byte streams; runs on demand only for visible
//   Smart Fold overlays, foldable log code blocks, and turn card raw logs.

export const DEFAULT_FOLD_THRESHOLD = 5;
export const MAX_SCAN_LINES = 400;
export const MAX_LINE_LENGTH = 512;

export type HighlightKind = "decision" | "approval" | "error";
export type LogCategory = "build" | "package" | "diff" | "output";
export type LogLineKind = HighlightKind | "noise" | "normal";

export type FoldSegment =
  | { kind: "highlight"; id: string; tone: HighlightKind; lines: string[]; startLine: number }
  | { kind: "plain"; id: string; lines: string[]; startLine: number }
  | { kind: "folded"; id: string; category: LogCategory; lines: string[]; preview: string; startLine: number };

export type FoldStats = {
  foldedBlocks: number;
  foldedLines: number;
  decisions: number;
  approvals: number;
  errors: number;
};

// Strips ANSI CSI, OSC (BEL or ST terminated), and 2-byte ESC sequences in one pass.
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

export function stripAnsi(raw: string): string {
  if (!raw.includes("\x1b")) return raw;
  return raw.replace(ANSI_ESCAPE, "");
}

function clampLine(line: string): string {
  const clean = stripAnsi(line).replace(/\r/g, "");
  return clean.length > MAX_LINE_LENGTH ? `${clean.slice(0, MAX_LINE_LENGTH - 1)}…` : clean;
}

// Explicit agent decision / SSOT / summary markers (always highlighted, never folded).
const DECISION_PATTERN = /(?:^|\s)\[(?:DECISION|SSOT|SUMMARY|VERDICT|PLAN)\](?:\s|$|:)/i;

// Interactive user approval / confirmation prompts (always highlighted, never folded).
const APPROVAL_PATTERN =
  /\b(?:do you want to proceed|allow once|allow always|approve(?:\s+this|\s+tool|\s+action)?|awaiting approval|requires approval|esc to cancel)\b|\[[yY]\/[nN]\]|\([yY]\/[nN]\)|(?:승인|진행할까요|허용할까요|계속할까요)/i;

// Non-zero error / failure / panic signals (always highlighted, never folded).
const ZERO_ERROR_BENIGN = /\b0\s+(?:errors?|failed|failures?)\b/i;
const ERROR_PATTERN =
  /(?:^|\s)(?:error(?:\[E\d+\])?:|ERR!|FATAL\b|Traceback \(most recent call last\)|AssertionError\b|TypeError:|ReferenceError:|SyntaxError:|panic:|thread '[^']+' panicked|FAIL\s+|Command exited with code [1-9]\d*|exited with (?:code|status) [1-9]\d*|Build failed\b|✗\s+)/i;

// Package manager / dependency resolution / install logs.
const PACKAGE_PATTERN =
  /^(?:\s*(?:npm|pnpm|yarn|bun|pip|pip3|uv|poetry|brew)\b|\s*(?:added|removed|changed|audited|up to date)\s+\d+\s+packages?|\s*(?:Progress:\s*resolved|Lockfile is up to date|Resolving|Fetching|Downloading|Unpacking|Installing|Linking|Collecting|Using cached|Requirement already satisfied|Successfully installed)\b)/i;

// Build tool / compiler / bundler progress logs.
const BUILD_PATTERN =
  /^(?:\s*(?:Compiling|Checking|Finished|Running|Building|Bundling|Transforming|Packaging|Generating|Linking|Fresh|Dirty|Updating|Creating|Waiting for file lock)\b|\s*(?:cargo|rustc|tsc|vite|esbuild|rollup|webpack|cmake|ninja|make|gcc|clang)\b|\s*(?:transforming|rendering chunks|computing gzip size|✓\s+\d+\s+modules|dist\/)|\s*warning(?:\[[^\]]+\])?:)/i;

// Git diff / patch lines.
const DIFF_HEADER_PATTERN = /^(?:diff --git |index [0-9a-f]{6,}\.\.[0-9a-f]{6,}|--- [ab/]|--- \/dev\/null|\+\+\+ [ab/]|\+\+\+ \/dev\/null|@@ -\d+)/;

const FOLDABLE_CODE_LANGUAGES = new Set([
  "",
  "log",
  "logs",
  "diff",
  "patch",
  "sh",
  "bash",
  "zsh",
  "shell",
  "console",
  "terminal",
  "text",
  "txt",
  "plain",
  "output",
]);

export function classifyLogLine(line: string, inDiff = false): LogLineKind {
  const trimmed = line.trim();
  if (!trimmed) return "normal";
  if (DECISION_PATTERN.test(trimmed)) return "decision";
  if (APPROVAL_PATTERN.test(trimmed)) return "approval";
  if (!ZERO_ERROR_BENIGN.test(trimmed) && ERROR_PATTERN.test(trimmed)) return "error";
  if (DIFF_HEADER_PATTERN.test(line)) return "noise";
  if (inDiff && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" "))) return "noise";
  if (PACKAGE_PATTERN.test(line) || BUILD_PATTERN.test(line)) return "noise";
  return "normal";
}

function detectCategory(lines: readonly string[]): LogCategory {
  let diffHits = 0;
  let pkgHits = 0;
  let buildHits = 0;
  for (const line of lines) {
    if (DIFF_HEADER_PATTERN.test(line)) diffHits += 2;
    else if (line.startsWith("+++") || line.startsWith("---")) diffHits += 1;
    if (PACKAGE_PATTERN.test(line)) pkgHits += 1;
    if (BUILD_PATTERN.test(line)) buildHits += 1;
  }
  if (diffHits >= 2) return "diff";
  if (pkgHits > 0 && pkgHits >= buildHits) return "package";
  if (buildHits > 0) return "build";
  return "output";
}

function previewOf(lines: readonly string[]): string {
  const first = lines.find((line) => line.trim() !== "")?.trim() ?? "";
  return first.length > 96 ? `${first.slice(0, 95)}…` : first;
}

/**
 * Classifies lines in one O(n) pass and collapses consecutive non-highlighted
 * runs of `>= threshold` lines (default 5) into expandable accordion segments.
 * Highlighted decisions, approvals, and errors are never collapsed.
 */
export function foldLogLines(rawLines: readonly string[], threshold = DEFAULT_FOLD_THRESHOLD): FoldSegment[] {
  const bounded = rawLines.length > MAX_SCAN_LINES ? rawLines.slice(rawLines.length - MAX_SCAN_LINES) : rawLines;
  const segments: FoldSegment[] = [];
  let inDiff = false;

  let buffer: string[] = [];
  let bufferStart = 0;
  let bufferKind: "highlight" | "body" | null = null;
  let bufferTone: HighlightKind | null = null;

  const flush = () => {
    if (buffer.length === 0 || !bufferKind) return;
    const id = `${bufferKind}-${bufferStart}-${buffer.length}`;
    if (bufferKind === "highlight" && bufferTone) {
      segments.push({ kind: "highlight", id, tone: bufferTone, lines: buffer, startLine: bufferStart });
    } else {
      const nonEmptyCount = buffer.filter((line) => line.trim() !== "").length;
      if (nonEmptyCount >= threshold) {
        segments.push({
          kind: "folded",
          id: `fold-${bufferStart}-${buffer.length}`,
          category: detectCategory(buffer),
          lines: buffer,
          preview: previewOf(buffer),
          startLine: bufferStart,
        });
      } else {
        segments.push({ kind: "plain", id: `plain-${bufferStart}-${buffer.length}`, lines: buffer, startLine: bufferStart });
      }
    }
    buffer = [];
    bufferKind = null;
    bufferTone = null;
  };

  for (let index = 0; index < bounded.length; index += 1) {
    const line = clampLine(bounded[index]!);
    if (DIFF_HEADER_PATTERN.test(line)) inDiff = true;
    else if (inDiff && line.trim() !== "" && !line.startsWith("+") && !line.startsWith("-") && !line.startsWith(" ") && !line.startsWith("\\")) {
      inDiff = false;
    }

    const kind = classifyLogLine(line, inDiff);
    if (kind === "decision" || kind === "approval" || kind === "error") {
      if (bufferKind === "highlight" && bufferTone === kind) {
        buffer.push(line);
      } else {
        flush();
        bufferKind = "highlight";
        bufferTone = kind;
        bufferStart = index;
        buffer = [line];
      }
    } else {
      if (bufferKind === "body") {
        buffer.push(line);
      } else {
        flush();
        bufferKind = "body";
        bufferTone = null;
        bufferStart = index;
        buffer = [line];
      }
    }
  }
  flush();
  return segments;
}

export function foldLogText(text: string, threshold = DEFAULT_FOLD_THRESHOLD): FoldSegment[] {
  if (!text) return [];
  const lines = text.split("\n");
  // Drop a single trailing empty line produced by trailing `\n`.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return foldLogLines(lines, threshold);
}

export function summarizeFoldSegments(segments: readonly FoldSegment[]): FoldStats {
  let foldedBlocks = 0;
  let foldedLines = 0;
  let decisions = 0;
  let approvals = 0;
  let errors = 0;
  for (const segment of segments) {
    if (segment.kind === "folded") {
      foldedBlocks += 1;
      foldedLines += segment.lines.length;
    } else if (segment.kind === "highlight") {
      if (segment.tone === "decision") decisions += 1;
      else if (segment.tone === "approval") approvals += 1;
      else if (segment.tone === "error") errors += 1;
    }
  }
  return { foldedBlocks, foldedLines, decisions, approvals, errors };
}

/**
 * Returns true when a fenced `CodeBlock` should open in Smart Fold mode by
 * default: non-source language (`log`, `diff`, `bash`, plain, etc.) with >= 5
 * collapsible lines containing recognized build/package/diff/highlight signals.
 */
export function shouldAutoFoldCodeBlock(code: string, language: string | null, threshold = DEFAULT_FOLD_THRESHOLD): boolean {
  const normalizedLang = (language ?? "").trim().toLowerCase();
  if (!FOLDABLE_CODE_LANGUAGES.has(normalizedLang)) return false;
  const segments = foldLogText(code, threshold);
  const folded = segments.filter((segment) => segment.kind === "folded");
  if (folded.length === 0) return false;
  if (normalizedLang === "diff" || normalizedLang === "patch" || normalizedLang === "log" || normalizedLang === "logs") {
    return true;
  }
  const hasHighlight = segments.some((segment) => segment.kind === "highlight");
  const hasTypedLog = folded.some((segment) => segment.category !== "output");
  return hasHighlight || hasTypedLog;
}

/**
 * Returns true when a plain (non-fenced) turn answer is raw build/package/diff
 * log output that should be rendered with Smart Fold instead of plain markdown.
 */
export function shouldAutoFoldTurnAnswer(text: string, threshold = DEFAULT_FOLD_THRESHOLD): boolean {
  if (!text || text.includes("```")) return false;
  const segments = foldLogText(text, threshold);
  const folded = segments.filter((segment) => segment.kind === "folded");
  if (folded.length === 0) return false;
  return folded.some((segment) => segment.category !== "output");
}
