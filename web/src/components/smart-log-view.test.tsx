// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBlock } from "./code-block";
import { SmartLogView } from "./smart-log-view";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const SAMPLE_BUILD_LOG = [
  "Downloading react@19.1.0",
  "Downloading vite@6.3.0",
  "Downloading tailwindcss@4.3.3",
  "Downloading lucide-react@1.48.0",
  "added 420 packages in 3s",
  "[DECISION] Keep localStorage appearance overrides separate from Rust core",
  "Compiling hide-core v0.1.0",
  "Compiling hided v0.1.0",
  "Compiling hide-holder v0.1.0",
  "Compiling hide-kit v0.1.0",
  "Compiling hide-vt v0.1.0",
  "error[E0425]: cannot find value `missing` in this scope",
  "[SSOT] design/tokens.json owns every color and spacing scale",
  "Do you want to proceed? [y/N]",
].join("\n");

describe("SmartLogView & CodeBlock smart folding", () => {
  it("folds 5+ line raw logs into accordions, highlights key lines, and expands on click", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<SmartLogView text={SAMPLE_BUILD_LOG} />);
      });

      const folded = container.querySelectorAll("[data-log-fold-block='folded']");
      expect(folded).toHaveLength(2);
      expect(container.querySelectorAll("[data-log-highlight='decision']")).toHaveLength(2);
      expect(container.querySelectorAll("[data-log-highlight='error']")).toHaveLength(1);
      expect(container.querySelectorAll("[data-log-highlight='approval']")).toHaveLength(1);
      expect(container.querySelector("[data-log-fold-raw]")).toBeNull();

      // Expand the first folded accordion to inspect the original raw lines.
      const trigger = container.querySelector<HTMLButtonElement>("[data-log-fold-trigger]")!;
      await act(async () => trigger.click());
      expect(container.querySelectorAll("[data-log-fold-block='expanded']")).toHaveLength(1);
      const raw = container.querySelector("[data-log-fold-raw]")!;
      expect(raw.textContent).toContain("Downloading react@19.1.0");
      expect(raw.textContent).toContain("added 420 packages in 3s");

      // Clicking again collapses it cleanly.
      await act(async () => trigger.click());
      expect(container.querySelector("[data-log-fold-raw]")).toBeNull();
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("auto-folds raw log CodeBlocks with a raw toggle, while keeping regular source code untouched", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const tsSource = [
      "export function sum(a: number, b: number) {",
      "  const x = a + 1;",
      "  const y = b + 1;",
      "  const z = x + y;",
      "  return z - 2;",
      "}",
    ].join("\n");
    try {
      await act(async () => {
        root.render(
          <>
            <CodeBlock code={SAMPLE_BUILD_LOG} language="log" />
            <CodeBlock code={tsSource} language="ts" />
          </>,
        );
      });

      const blocks = container.querySelectorAll("[data-code-block='true']");
      expect(blocks).toHaveLength(2);
      // First block (log) starts folded with toggle button.
      expect(blocks[0]!.querySelector("[data-code-block-smart-fold='true']")).not.toBeNull();
      const toggle = blocks[0]!.querySelector<HTMLButtonElement>("[data-code-block-fold-toggle='folded']")!;
      expect(toggle).not.toBeNull();

      // Toggling reveals full raw <pre>.
      await act(async () => toggle.click());
      expect(blocks[0]!.querySelector("[data-code-block-smart-fold='true']")).toBeNull();
      expect(blocks[0]!.querySelector("pre")!.textContent).toContain("Compiling hide-core v0.1.0");

      // Second block (TypeScript) never auto-folds.
      expect(blocks[1]!.querySelector("[data-code-block-smart-fold='true']")).toBeNull();
      expect(blocks[1]!.querySelector("[data-code-block-fold-toggle]")).toBeNull();
    } finally {
      await act(async () => root.unmount());
    }
  });
});
