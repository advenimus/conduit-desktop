import type { AriaAttributes } from "react";

/** The surfaces and edges several parts share, so a card, a menu and a field look the same everywhere. Each holds no size and no padding. */

/** The crisp sheet: a card, the upper layer of a tray card. Add its corners (rounded-lg). */
export const SHEET = "border border-sheet-line bg-sheet shadow-raised";

/** The quiet layer a sheet lies on. */
export const TRAY = "rounded-tray border border-hairline bg-tray";

/** The same two layers when they hold something that needs the person: one amber line around both. */
export const TRAY_WAITING = "rounded-tray border border-waiting-line bg-waiting";
export const SHEET_WAITING = "border border-waiting-line bg-sheet shadow-raised";

/** Something to press that is not filled: a plain button, a chip. It stays visible on Midnight's black pages. */
export const FLAT_PLATE = "border border-plate-line bg-(--c-btn-secondary-bg) text-(--c-btn-secondary-fg)";
export const PLATE = `${FLAT_PLATE} shadow-raised`;

/** What floats over the page: a menu, a popover, a message. A dialog adds its own corners and shadow-modal. */
export const FLOATING = "on-overlay rounded-lg border border-overlay-line bg-overlay text-ink shadow-overlay";

/** The box of anything a person types or picks in, without the color of its edge. */
export const FIELD_BOX =
  "rounded-md border bg-input text-(--c-input-fg) placeholder:text-(--c-input-placeholder) disabled:border-line disabled:bg-well disabled:text-ink-muted";

/** A FormField with an error marks its control with aria-invalid, so the edge follows without a prop of its own. */
export function ariaInvalid(value: AriaAttributes["aria-invalid"]): boolean {
  return value === true || value === "true";
}

/** The field's edge, and its ring for the element that takes the focus itself. */
export function fieldEdge(invalid = false): string {
  return invalid ? "border-danger focus-ring focus-visible:outline-danger" : "border-edge focus-ring";
}

/**
 * What a fill says, said once more for Windows' contrast themes, which take every fill away: a line in the system's own
 * color around the chosen one, or the same color for a line that was a fill. The focus ring is twice as thick and wins.
 */
export const SELECTED_OUTLINE = "forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[Highlight]";
export const SELECTED_LINE = "forced-colors:after:bg-[Highlight]";

/**
 * A checkbox, a radio and a switch that is on: filled with the key color. A contrast theme takes that fill away, and with
 * it the only thing that says "on", so there it is the system's own color for what is chosen, also while it is pressed.
 */
export const CHECKED_FILL = [
  "border-checked-edge bg-btn-primary bg-btn-shade enabled:hover:bg-btn-primary-hover enabled:active:bg-btn-primary-edge",
  "forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:enabled:hover:bg-[Highlight] forced-colors:enabled:active:bg-[Highlight]",
].join(" ");

/** A pressable part that cannot be used right now. */
export const DISABLED = "disabled:pointer-events-none disabled:opacity-50";
