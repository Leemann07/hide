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
