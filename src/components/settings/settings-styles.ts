import { HINT_CLASS, SECTION_LABEL_CLASS } from "../ui";
// Shared looks of the Settings tabs. Section labels keep their element (<label> or <h3>) where the
// harness or a test reads it; only the look is shared.

/** A section label: `<label>` or `<h3>` with the section label look. */
export const SECTION_LABEL = `block ${SECTION_LABEL_CLASS}`;

/** A hint or description under a control. */
export const HINT = HINT_CLASS;

/** A value beside a label, such as a slider's percentage. */
export const CAPTION = "text-meta text-ink-muted tabular-nums";

/** A Select in a SettingsRow's toggle slot, on the right of its title. */
export const ROW_SELECT = "w-52! shrink-0";
