// Local appearance overrides (body font, reading line-height, background and
// foreground colors) stored in localStorage so upstream Rust core schemas stay
// untouched. `App.tsx` applies these CSS variables to `document.documentElement`
// and refreshes xterm.js + CodeMirror whenever they change.

import { useSyncExternalStore } from "react";
import { BG_PRESET_HEX, FG_PRESET_HEX } from "./generated/accents";

export const CUSTOM_APPEARANCE_STORAGE_KEY = "hide.custom_appearance.v1";

export type BodyFontId = "default" | "pretendard" | "inter" | "sf-pro" | "apple-sd-gothic";

export type BgPresetId = keyof typeof BG_PRESET_HEX;
export type FgPresetId = keyof typeof FG_PRESET_HEX;

export type CustomAppearance = {
  bodyFont: BodyFontId;
  lineHeight: number;
  backgroundHex: string | null;
  foregroundHex: string | null;
};

export const LINE_HEIGHT_MIN = 1.4;
export const LINE_HEIGHT_MAX = 1.9;
export const LINE_HEIGHT_STEP = 0.05;
export const LINE_HEIGHT_DEFAULT = 1.65;

export const DEFAULT_CUSTOM_APPEARANCE: CustomAppearance = {
  bodyFont: "default",
  lineHeight: LINE_HEIGHT_DEFAULT,
  backgroundHex: null,
  foregroundHex: null,
};

export const BODY_FONT_STACKS: Record<BodyFontId, string | null> = {
  default: null,
  pretendard: 'Pretendard, Inter, "Apple SD Gothic Neo", -apple-system, system-ui, sans-serif',
  inter: 'Inter, Pretendard, "Apple SD Gothic Neo", -apple-system, system-ui, sans-serif',
  "sf-pro": '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Apple SD Gothic Neo", Pretendard, sans-serif',
  "apple-sd-gothic": '"Apple SD Gothic Neo", "AppleSDGothicNeo-Regular", -apple-system, Pretendard, sans-serif',
};

export const BODY_FONT_CHOICES: readonly BodyFontId[] = ["default", "pretendard", "inter", "sf-pro", "apple-sd-gothic"];

export const BG_PRESET_CHOICES: readonly { id: BgPresetId; swatch: string }[] = [
  { id: "warm-charcoal", swatch: "bg-bg-choice-warm-charcoal" },
  { id: "deep-charcoal", swatch: "bg-bg-choice-deep-charcoal" },
  { id: "soft-graphite", swatch: "bg-bg-choice-soft-graphite" },
  { id: "warm-paper", swatch: "bg-bg-choice-warm-paper" },
];

export const FG_PRESET_CHOICES: readonly { id: FgPresetId; swatch: string }[] = [
  { id: "soft-cream", swatch: "bg-fg-choice-soft-cream" },
  { id: "warm-ivory", swatch: "bg-fg-choice-warm-ivory" },
  { id: "muted-stone", swatch: "bg-fg-choice-muted-stone" },
  { id: "warm-ink", swatch: "bg-fg-choice-warm-ink" },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function usableBodyFont(value: unknown): BodyFontId {
  return typeof value === "string" && BODY_FONT_CHOICES.includes(value as BodyFontId) ? (value as BodyFontId) : "default";
}

export function usableLineHeight(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return LINE_HEIGHT_DEFAULT;
  const clamped = Math.min(LINE_HEIGHT_MAX, Math.max(LINE_HEIGHT_MIN, value));
  return Math.round(clamped * 100) / 100;
}

export function usableCustomColor(value: unknown): string | null {
  return typeof value === "string" && HEX_COLOR.test(value.trim()) ? value.trim().toLowerCase() : null;
}

export function bgPresetNameOf(hex: string | null): BgPresetId | null {
  if (!hex) return null;
  const lower = hex.toLowerCase();
  const found = (Object.entries(BG_PRESET_HEX) as [BgPresetId, string][]).find(([, value]) => value === lower);
  return found ? found[0] : null;
}

export function fgPresetNameOf(hex: string | null): FgPresetId | null {
  if (!hex) return null;
  const lower = hex.toLowerCase();
  const found = (Object.entries(FG_PRESET_HEX) as [FgPresetId, string][]).find(([, value]) => value === lower);
  return found ? found[0] : null;
}

export function normalizeCustomAppearance(raw: unknown): CustomAppearance {
  if (!raw || typeof raw !== "object") return DEFAULT_CUSTOM_APPEARANCE;
  const record = raw as Record<string, unknown>;
  return {
    bodyFont: usableBodyFont(record.bodyFont),
    lineHeight: usableLineHeight(record.lineHeight),
    backgroundHex: usableCustomColor(record.backgroundHex),
    foregroundHex: usableCustomColor(record.foregroundHex),
  };
}

export function hasCustomAppearanceOverride(prefs: CustomAppearance): boolean {
  return (
    prefs.bodyFont !== DEFAULT_CUSTOM_APPEARANCE.bodyFont ||
    prefs.lineHeight !== DEFAULT_CUSTOM_APPEARANCE.lineHeight ||
    prefs.backgroundHex !== null ||
    prefs.foregroundHex !== null
  );
}

function browserStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readCustomAppearance(storage: Storage | null = browserStorage()): CustomAppearance {
  if (!storage) return DEFAULT_CUSTOM_APPEARANCE;
  try {
    const raw = storage.getItem(CUSTOM_APPEARANCE_STORAGE_KEY);
    if (!raw) return DEFAULT_CUSTOM_APPEARANCE;
    return normalizeCustomAppearance(JSON.parse(raw));
  } catch {
    return DEFAULT_CUSTOM_APPEARANCE;
  }
}

export function writeCustomAppearance(next: CustomAppearance, storage: Storage | null = browserStorage()): void {
  if (!storage) return;
  try {
    if (!hasCustomAppearanceOverride(next)) storage.removeItem(CUSTOM_APPEARANCE_STORAGE_KEY);
    else storage.setItem(CUSTOM_APPEARANCE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Keep the choice in memory when storage is unavailable or full.
  }
}

/**
 * Applies the local appearance overrides directly to `document.documentElement`
 * CSS custom properties so Tailwind utilities, CodeMirror, Markdown cards, and
 * xterm.js (`applyTerminalTheme`) all pick up the exact values.
 */
export function applyCustomAppearance(prefs: CustomAppearance, root: HTMLElement = document.documentElement): void {
  const style = root.style;
  const fontStack = BODY_FONT_STACKS[prefs.bodyFont];
  if (fontStack) style.setProperty("--font-sans", fontStack);
  else style.removeProperty("--font-sans");

  const leading = String(usableLineHeight(prefs.lineHeight));
  style.setProperty("--reading-leading", leading);
  style.setProperty("--document-leading", leading);
  style.setProperty("--document-leading-cjk", leading);

  if (prefs.backgroundHex) {
    style.setProperty("--background", prefs.backgroundHex);
    style.setProperty("--sidebar", `color-mix(in oklab, ${prefs.backgroundHex} 94%, var(--foreground))`);
    style.setProperty("--card", `color-mix(in oklab, ${prefs.backgroundHex} 90%, var(--foreground))`);
    style.setProperty("--dialog", `color-mix(in oklab, ${prefs.backgroundHex} 90%, var(--foreground))`);
    style.setProperty("--muted", `color-mix(in oklab, ${prefs.backgroundHex} 90%, var(--foreground))`);
  } else {
    style.removeProperty("--background");
    style.removeProperty("--sidebar");
    style.removeProperty("--card");
    style.removeProperty("--dialog");
    style.removeProperty("--muted");
  }

  if (prefs.foregroundHex) {
    style.setProperty("--foreground", prefs.foregroundHex);
    style.setProperty("--card-foreground", prefs.foregroundHex);
    style.setProperty("--popover-foreground", prefs.foregroundHex);
    style.setProperty("--sidebar-foreground", prefs.foregroundHex);
  } else {
    style.removeProperty("--foreground");
    style.removeProperty("--card-foreground");
    style.removeProperty("--popover-foreground");
    style.removeProperty("--sidebar-foreground");
  }
}

/** Reads the currently rendered hex for `--background` or `--foreground` for color picker initial values. */
export function computedCssHex(variable: "--background" | "--foreground", fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  if (HEX_COLOR.test(value)) return value.toLowerCase();
  return fallback;
}

const listeners = new Set<() => void>();
let snapshot: CustomAppearance = readCustomAppearance();
let storageListening = false;

function sameAppearance(a: CustomAppearance, b: CustomAppearance): boolean {
  return (
    a.bodyFont === b.bodyFont &&
    a.lineHeight === b.lineHeight &&
    a.backgroundHex === b.backgroundHex &&
    a.foregroundHex === b.foregroundHex
  );
}

function notify() {
  for (const listener of listeners) listener();
}

function ensureStorageListener() {
  if (storageListening || typeof window === "undefined") return;
  storageListening = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== CUSTOM_APPEARANCE_STORAGE_KEY) return;
    const next = readCustomAppearance();
    if (sameAppearance(snapshot, next)) return;
    snapshot = next;
    notify();
  });
}

function commit(patch: Partial<CustomAppearance>) {
  const next = normalizeCustomAppearance({ ...snapshot, ...patch });
  if (sameAppearance(snapshot, next)) return;
  snapshot = next;
  writeCustomAppearance(next);
  notify();
}

export function setCustomBodyFont(bodyFont: BodyFontId): void {
  commit({ bodyFont });
}

export function setCustomLineHeight(lineHeight: number): void {
  commit({ lineHeight });
}

export function setCustomBackground(backgroundHex: string | null): void {
  commit({ backgroundHex });
}

export function setCustomForeground(foregroundHex: string | null): void {
  commit({ foregroundHex });
}

export function resetCustomAppearance(): void {
  commit(DEFAULT_CUSTOM_APPEARANCE);
}

export function useCustomAppearance(): CustomAppearance {
  ensureStorageListener();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
    () => DEFAULT_CUSTOM_APPEARANCE,
  );
}
