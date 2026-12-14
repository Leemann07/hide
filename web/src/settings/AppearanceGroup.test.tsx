// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createActions } from "../actions";
import { TooltipProvider } from "../components/ui/tooltip";
import { resetCustomAppearance } from "../customAppearance";
import { BG_PRESET_HEX } from "../generated/accents";
import { useShellStore } from "../store";
import { AppearanceGroup } from "./AppearanceGroup";

// The shell's modules reach xterm, which asks jsdom for a canvas it lacks.
vi.hoisted(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

/** Types into a controlled input the way a person does, so React sees the change. */
function type(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("saves the terminal font on the Enter that is not an input method's, and not on the one that confirms a syllable", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const sent: unknown[] = [];
  const actions = createActions((event) => { sent.push(event); return true; });
  const saved = () => sent.filter((event) => JSON.stringify(event).includes("terminal_font_family"));
  try {
    await act(async () => {
      useShellStore.setState({ connection: "live", rest: { ui_state: {} } } as never);
      root.render(<TooltipProvider><AppearanceGroup actions={actions} /></TooltipProvider>);
    });
    const field = container.querySelector<HTMLInputElement>("[data-terminal-font]")!;
    await act(async () => type(field, "한글"));
    // Chromium marks the confirming Enter as composing; Safari sends it after compositionend with only keyCode 229.
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, keyCode: 229 })));
    expect(saved()).toEqual([]);
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(saved()).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
  }
});

it("renders body font, line-height, and background/text color controls with reset", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  resetCustomAppearance();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const actions = createActions(() => true);
  try {
    await act(async () => {
      useShellStore.setState({ connection: "live", rest: { ui_state: {} } } as never);
      root.render(<TooltipProvider><AppearanceGroup actions={actions} /></TooltipProvider>);
    });
    expect(container.querySelector("[data-body-font]")).not.toBeNull();
    expect(container.querySelector("[data-line-height]")).not.toBeNull();
    const bgPicker = container.querySelector<HTMLInputElement>("[data-bg-color-picker]")!;
    const fgPicker = container.querySelector<HTMLInputElement>("[data-fg-color-picker]")!;
    expect(bgPicker).not.toBeNull();
    expect(fgPicker).not.toBeNull();
    await act(async () => {
      type(bgPicker, BG_PRESET_HEX["deep-charcoal"]);
      bgPicker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector("[data-bg-color-reset]")).not.toBeNull();
    expect(container.querySelector("[data-custom-appearance-reset-all]")).not.toBeNull();
    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-custom-appearance-reset-all]")!.click();
    });
    expect(container.querySelector("[data-bg-color-reset]")).toBeNull();
  } finally {
    resetCustomAppearance();
    await act(async () => root.unmount());
  }
});

it("sets the text color by a typed tone number, keeps it in 0–100, and shows the contrast", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  resetCustomAppearance();
  const { textToneOf } = await import("../customAppearance");
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const actions = createActions(() => true);
  try {
    await act(async () => {
      useShellStore.setState({ connection: "live", rest: { ui_state: {} } } as never);
      root.render(<TooltipProvider><AppearanceGroup actions={actions} /></TooltipProvider>);
    });
    expect(container.querySelector("[data-text-tone]")).not.toBeNull();
    const field = container.querySelector<HTMLInputElement>("[data-text-tone-field]")!;
    await act(async () => type(field, "72"));
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const fgPicker = container.querySelector<HTMLInputElement>("[data-fg-color-picker]")!;
    expect(container.querySelector("[data-fg-color-reset]")).not.toBeNull();
    expect(textToneOf(fgPicker.value)).toBe(72);
    expect(field.value).toBe("72");
    expect(Number(container.querySelector("[data-text-tone-contrast]")!.getAttribute("data-text-tone-contrast"))).toBeGreaterThan(1);
    await act(async () => type(field, "250"));
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(field.value).toBe("100");
    await act(async () => type(field, ""));
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(field.value).toBe("100");
  } finally {
    resetCustomAppearance();
    await act(async () => root.unmount());
  }
});

it("takes a text or background color typed as a code, and returns to the color in use on a bad code", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  resetCustomAppearance();
  const { FG_PRESET_HEX } = await import("../generated/accents");
  const stone = FG_PRESET_HEX["muted-stone"];
  const graphite = BG_PRESET_HEX["soft-graphite"];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const actions = createActions(() => true);
  const enter = (field: HTMLInputElement) => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  try {
    await act(async () => {
      useShellStore.setState({ connection: "live", rest: { ui_state: {} } } as never);
      root.render(<TooltipProvider><AppearanceGroup actions={actions} /></TooltipProvider>);
    });
    const fgCode = container.querySelector<HTMLInputElement>("[data-fg-color-code]")!;
    await act(async () => type(fgCode, stone.slice(1).toUpperCase()));
    await act(async () => enter(fgCode));
    expect(container.querySelector<HTMLInputElement>("[data-fg-color-picker]")!.value).toBe(stone);
    expect(fgCode.value).toBe(stone);
    await act(async () => type(fgCode, "nope"));
    await act(async () => enter(fgCode));
    expect(fgCode.value).toBe(stone);
    const bgCode = container.querySelector<HTMLInputElement>("[data-bg-color-code]")!;
    await act(async () => type(bgCode, graphite));
    await act(async () => enter(bgCode));
    expect(container.querySelector<HTMLInputElement>("[data-bg-color-picker]")!.value).toBe(graphite);
  } finally {
    resetCustomAppearance();
    await act(async () => root.unmount());
  }
});
