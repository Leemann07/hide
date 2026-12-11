import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/utils";

/**
 * Native color swatch picker wrapped inside `components/ui` so screens never
 * emit raw `<input>` elements outside the UI primitives contract.
 */
export function ColorPicker({ className, ...props }: Omit<ComponentPropsWithoutRef<"input">, "type">) {
  return (
    <input
      type="color"
      className={cn(
        "h-(--size-control-sm) w-(--size-control-lg) cursor-pointer rounded-sm border border-input bg-transparent p-xxs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-(--opacity-disabled)",
        className,
      )}
      {...props}
    />
  );
}
