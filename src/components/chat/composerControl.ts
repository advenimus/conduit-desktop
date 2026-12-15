import { cx } from "../ui";

const BASE =
  "flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-meta transition-[color,background-color] duration-100 enabled:hover:bg-hover enabled:hover:text-ink disabled:opacity-40";

/**
 * The message box's controls (model, mode, reach, memory): quiet text buttons in one row, no outlines.
 * `on` is a menu that is open or a toggle that is set; `tone` replaces the resting text colour.
 */
export function composerControl({ on = false, tone = "text-ink-secondary", className }: { on?: boolean; tone?: string; className?: string } = {}): string {
  return cx(BASE, on ? "bg-hover text-ink" : tone, className);
}
