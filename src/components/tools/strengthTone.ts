import type { ProgressBarTone } from "@conduit/design-system";

// Five strength steps on the three status tones: the word beside the bar tells the steps apart.
const TONES: Readonly<Record<string, ProgressBarTone>> = {
  "red-500": "danger",
  "orange-500": "danger",
  "yellow-500": "warning",
  "green-500": "success",
  "emerald-500": "success",
};

/** The bar's tone for a `scorePassword` color name. */
export function strengthTone(color: string): ProgressBarTone {
  return TONES[color] ?? "danger";
}
