// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  applyCustomAppearance,
  BG_PRESET_CHOICES,
  bgPresetNameOf,
  CUSTOM_APPEARANCE_STORAGE_KEY,
  DEFAULT_CUSTOM_APPEARANCE,
  FG_PRESET_CHOICES,
  fgPresetNameOf,
  LINE_HEIGHT_DEFAULT,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  normalizeCustomAppearance,
  readCustomAppearance,
  usableBodyFont,
  usableCustomColor,
  usableLineHeight,
  writeCustomAppearance,
} from "./customAppearance";
import { BG_PRESET_HEX, FG_PRESET_HEX } from "./generated/accents";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => map.delete(key),
    setItem: (key, value) => map.set(key, value),
  };
}

describe("customAppearance", () => {
  it("validates fonts, line heights, and hex colors safely", () => {
    expect(usableBodyFont("pretendard")).toBe("pretendard");
    expect(usableBodyFont("apple-sd-gothic")).toBe("apple-sd-gothic");
    expect(usableBodyFont("unknown")).toBe("default");

    expect(usableLineHeight(1.65)).toBe(1.65);
    expect(usableLineHeight(1.1)).toBe(LINE_HEIGHT_MIN);
    expect(usableLineHeight(2.5)).toBe(LINE_HEIGHT_MAX);
    expect(usableLineHeight("bad")).toBe(LINE_HEIGHT_DEFAULT);

    expect(usableCustomColor("#1B1916")).toBe("#1b1916");
    expect(usableCustomColor("red")).toBeNull();
    expect(usableCustomColor("#fff")).toBeNull();
  });

  it("maps preset hex values to preset identifiers", () => {
    for (const preset of BG_PRESET_CHOICES) {
      expect(bgPresetNameOf(BG_PRESET_HEX[preset.id])).toBe(preset.id);
    }
    for (const preset of FG_PRESET_CHOICES) {
      expect(fgPresetNameOf(FG_PRESET_HEX[preset.id])).toBe(preset.id);
    }
    expect(bgPresetNameOf("#123456")).toBeNull();
  });

  it("persists overrides to storage and removes key when reset to defaults", () => {
    const storage = memoryStorage();
    const custom = normalizeCustomAppearance({
      bodyFont: "sf-pro",
      lineHeight: 1.75,
      backgroundHex: "#18191C",
      foregroundHex: "#EBE8E3",
    });
    writeCustomAppearance(custom, storage);
    expect(storage.getItem(CUSTOM_APPEARANCE_STORAGE_KEY)).not.toBeNull();
    expect(readCustomAppearance(storage)).toEqual(custom);

    writeCustomAppearance(DEFAULT_CUSTOM_APPEARANCE, storage);
    expect(storage.getItem(CUSTOM_APPEARANCE_STORAGE_KEY)).toBeNull();
    expect(readCustomAppearance(storage)).toEqual(DEFAULT_CUSTOM_APPEARANCE);
  });

  it("applies and clears CSS custom properties on root element", () => {
    const root = document.createElement("html");
    applyCustomAppearance(
      {
        bodyFont: "apple-sd-gothic",
        lineHeight: 1.7,
        backgroundHex: "#18191c",
        foregroundHex: "#e4e2dd",
      },
      root,
    );
    expect(root.style.getPropertyValue("--font-sans")).toContain("Apple SD Gothic Neo");
    expect(root.style.getPropertyValue("--reading-leading")).toBe("1.7");
    expect(root.style.getPropertyValue("--document-leading")).toBe("1.7");
    expect(root.style.getPropertyValue("--background")).toBe("#18191c");
    expect(root.style.getPropertyValue("--foreground")).toBe("#e4e2dd");

    applyCustomAppearance(DEFAULT_CUSTOM_APPEARANCE, root);
    expect(root.style.getPropertyValue("--font-sans")).toBe("");
    expect(root.style.getPropertyValue("--reading-leading")).toBe("1.65");
    expect(root.style.getPropertyValue("--background")).toBe("");
    expect(root.style.getPropertyValue("--foreground")).toBe("");
  });
});

describe("text tone", () => {
  // Below about tone 7 sRGB has no 8-bit color but black (#010101 is already
  // tone 7), so the exact round trip is checked over the range text uses.
  it("reads a tone and sets it back to the same number for every preset and step", async () => {
    const { textToneOf, withTextTone } = await import("./customAppearance");
    const { FG_PRESET_HEX } = await import("./generated/accents");
    for (const hex of Object.values(FG_PRESET_HEX)) {
      for (let tone = 10; tone <= 99; tone += 1) expect(textToneOf(withTextTone(hex, tone))).toBe(tone);
    }
  });

  it("keeps the color's hue: a warm cream stays warmer (more red than blue) when it is darkened", async () => {
    const { withTextTone } = await import("./customAppearance");
    const darker = withTextTone("#e7e4df", 60);
    const [r, , b] = [1, 3, 5].map((at) => parseInt(darker.slice(at, at + 2), 16)) as [number, number, number];
    expect(r).toBeGreaterThan(b);
  });

  it("clamps the tone to 0–100 and reaches black and white at the ends", async () => {
    const { withTextTone } = await import("./customAppearance");
    expect(withTextTone("#e7e4df", -20)).toBe("#000000");
    expect(withTextTone("#e7e4df", 140)).toBe("#ffffff");
  });

  it("measures WCAG contrast either way round", async () => {
    const { contrastRatio } = await import("./customAppearance");
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#1b1916", "#1b1916")).toBeCloseTo(1, 5);
  });
});

describe("color code", () => {
  it("reads #rrggbb, rrggbb and the short #rgb, and refuses anything else", async () => {
    const { parseColorCode } = await import("./customAppearance");
    expect(parseColorCode(" #E7E4DF ")).toBe("#e7e4df");
    expect(parseColorCode("e7e4df")).toBe("#e7e4df");
    expect(parseColorCode("#abc")).toBe("#aabbcc");
    expect(parseColorCode("#12345g")).toBeNull();
    expect(parseColorCode("")).toBeNull();
  });
});
