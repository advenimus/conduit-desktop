import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "../shared/cx";
import { asButtons, FieldButtons } from "../shared/fieldButtons";
import { ariaInvalid, FIELD_BOX, fieldEdge } from "../shared/surfaces";

export interface TextareaProps extends ComponentPropsWithRef<"textarea"> {
  invalid?: boolean;
  /** The code font, for a key, a command or a script. */
  mono?: boolean;
  /**
   * Only the words, for a box around the field and its controls. That box draws the edge, the ring and the red of an
   * error. `rows` sets the height.
   */
  bare?: boolean;
  /** The person can drag it taller. Always so, but `bare` has to ask for it. */
  resizable?: boolean;
  /**
   * One small IconButton at the top right. Two or three go in a list: [show, copy]. The words keep clear of them. For a
   * button that comes and goes pass false in its place, not undefined, so the field stays the same one and keeps the focus.
   */
  trailing?: ReactNode;
}

/** The space beside the words, by how many buttons stand at their right: as much as in a TextInput. */
const SIDES = ["px-2.5", "pl-2.5 pr-8", "pl-2.5 pr-15.5", "pl-2.5 pr-22"] as const;
const BARE_SIDES = ["px-3", "pl-3 pr-8", "pl-3 pr-15.5", "pl-3 pr-22"] as const;

// Two strokes in the quiet ink, clear of the rounded corner, in place of the browser's own grip.
const GRIP =
  "[&::-webkit-resizer]:[background:linear-gradient(135deg,transparent_3px,var(--c-ink-muted)_3px_4px,transparent_4px_5px,var(--c-ink-muted)_5px_6px,transparent_6px)_0_0/5px_5px_no-repeat]";

const BARE =
  "bg-transparent py-2.5 text-(--c-input-fg) outline-hidden forced-colors:outline-0 placeholder:text-(--c-input-placeholder) disabled:text-ink-muted";

// A dialog keeps the last line of its text from being one word. In a field that would move words while the person types.
const AS_TYPED = "text-wrap";

export function Textarea({ invalid = false, mono = false, bare = false, resizable = !bare, trailing, className, ...rest }: TextareaProps) {
  const buttons = Array.isArray(trailing) ? asButtons(trailing) : [trailing].filter(Boolean);
  const count = Math.min(buttons.length, SIDES.length - 1);
  const field = (
    <textarea
      aria-invalid={invalid || undefined}
      className={cx(
        "block w-full text-body",
        AS_TYPED,
        mono && "font-mono",
        resizable ? cx("min-h-22 resize-y disabled:resize-none", GRIP) : "resize-none",
        bare
          ? cx(BARE_SIDES[count], BARE)
          : cx(SIDES[count], "py-1.25", FIELD_BOX, fieldEdge(invalid || ariaInvalid(rest["aria-invalid"]))),
        className,
      )}
      {...rest}
    />
  );
  if (trailing === undefined) return field;
  return (
    <span className="relative block w-full">
      {field}
      {buttons.length > 0 && <FieldButtons buttons={buttons} className="top-1 right-1" />}
    </span>
  );
}
