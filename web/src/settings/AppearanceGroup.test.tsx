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
