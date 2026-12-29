import type { ComponentPropsWithRef, ReactNode } from "react";
import { ClockIcon } from "../../icons";
import { cx } from "../shared/cx";
import { asButtons, FieldButtons } from "../shared/fieldButtons";
import { ariaInvalid, FIELD_BOX, fieldEdge } from "../shared/surfaces";

export type TextInputSize = "sm" | "md" | "lg";

export interface TextInputProps extends Omit<ComponentPropsWithRef<"input">, "size"> {
  /**
   * "sm" (26px) is for a name changed in place, in a tab or a row. The letters keep their size.
   * "lg" (36px, 15px letters) is for the one value a dialog is about, such as a password it made.
   */
  size?: TextInputSize;
  invalid?: boolean;
  /** The code font, for what a person types or pastes as code: a command, a path, a key. */
  mono?: boolean;
  /** A 16px icon near the left edge. */
  leading?: ReactNode;
  /** A 16px icon or a small IconButton. Two or three small IconButtons go in a list: [show, copy]. */
  trailing?: ReactNode;
}

interface Box {
  height: string;
  text: string;
  start: string;
  startIcon: string;
  end: string;
  endIcon: string;
  /** Puts the 20px button of the clock right around the 16px drawing, so its focus ring does not touch it. */
  endMark: string;
  leading: string;
  trailing: string;
  /** Two or three buttons: where the last one ends, and the room they take from the words. */
  buttons: string;
  buttonsRoom: Readonly<Record<2 | 3, string>>;
}

const BOX: Readonly<Record<TextInputSize, Box>> = {
  sm: { height: "h-control-sm", text: "text-body", start: "pl-1.5", startIcon: "pl-7", end: "pr-1.5", endIcon: "pr-7", endMark: "pr-0.75", leading: "left-1.5", trailing: "right-1.25", buttons: "right-0.25", buttonsRoom: { 2: "pr-14", 3: "pr-20.5" } },
  md: { height: "h-control", text: "text-body", start: "pl-2.5", startIcon: "pl-8", end: "pr-2.5", endIcon: "pr-8", endMark: "pr-1.5", leading: "left-2.5", trailing: "right-2", buttons: "right-1", buttonsRoom: { 2: "pr-15.5", 3: "pr-22" } },
  lg: { height: "h-control-lg", text: "text-dialog", start: "pl-3", startIcon: "pl-9", end: "pr-3", endIcon: "pr-9", endMark: "pr-2", leading: "left-3", trailing: "right-2.5", buttons: "right-1.5", buttonsRoom: { 2: "pr-16", 3: "pr-22.5" } },
};

// The browser's own clock is pure black or white. Ours takes its place, and its button stays under it for the pointer and the keyboard.
// The browser draws the button's focus ring and takes only the color from us: a page's :focus-visible does not match inside the field.
const TIME_MARK =
  "[&::-webkit-calendar-picker-indicator]:size-5 [&::-webkit-calendar-picker-indicator]:rounded [&::-webkit-calendar-picker-indicator]:bg-none [&::-webkit-calendar-picker-indicator]:p-0 [&::-webkit-calendar-picker-indicator]:outline-focus";

export function TextInput({ size = "md", invalid = false, mono = false, leading, trailing, className, type = "text", ...rest }: TextInputProps) {
  const box = BOX[size];
  const buttons = asButtons(trailing);
  const row = buttons.length === 2 || buttons.length === 3 ? buttons.length : null;
  const clock = type === "time" && !trailing;
  const input = (
    <input
      type={type}
      aria-invalid={invalid || undefined}
      className={cx(
        box.height,
        "w-full",
        box.text,
        mono && "font-mono",
        FIELD_BOX,
        fieldEdge(invalid || ariaInvalid(rest["aria-invalid"])),
        leading ? box.startIcon : box.start,
        row ? box.buttonsRoom[row] : trailing ? box.endIcon : clock ? cx(box.endMark, TIME_MARK) : box.end,
        className,
      )}
      {...rest}
    />
  );
  if (!leading && !trailing && !clock) return input;
  return (
    <span className="relative block w-full">
      {leading && (
        <span className={cx("pointer-events-none absolute top-1/2 flex size-4 -translate-y-1/2 items-center justify-center text-ink-muted", box.leading)}>
          {leading}
        </span>
      )}
      {input}
      {trailing && !row && (
        <span className={cx("absolute top-1/2 flex size-4 -translate-y-1/2 items-center justify-center", box.trailing)}>{trailing}</span>
      )}
      {row && <FieldButtons buttons={buttons} className={cx("top-1/2 -translate-y-1/2", box.buttons)} />}
      {clock && <ClockIcon size={16} className={cx("pointer-events-none absolute top-1/2 -translate-y-1/2 text-ink-muted", box.trailing)} />}
    </span>
  );
}
