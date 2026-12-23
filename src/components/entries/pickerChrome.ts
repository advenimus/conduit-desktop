import { SECTION_LABEL_CLASS, cx } from "../ui";

/** The overlay look of the in-app pickers (spec 3.16): position and size stay with each picker. */
export const PICKER_PANEL = "fixed z-(--c-z-popover) rounded-lg border border-overlay-border bg-overlay text-ink shadow-overlay";

export const PICKER_TITLE = SECTION_LABEL_CLASS;

/** The "Use default" row: selected when no custom value is set. */
export function defaultRowClass(selected: boolean): string {
  return cx(
    "flex h-7 w-full items-center rounded-md px-2 text-left text-body transition-colors",
    selected ? "bg-selected text-ink" : "text-ink-secondary hover:bg-hover",
  );
}
