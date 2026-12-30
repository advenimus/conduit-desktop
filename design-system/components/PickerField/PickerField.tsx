import type { ComponentPropsWithRef, ReactNode } from "react";
import { ChevronDownIcon, FolderOpenIcon } from "../../icons";
import { cx } from "../shared/cx";
import { ariaInvalid, FIELD_BOX, fieldEdge } from "../shared/surfaces";
import { SELECT_WIDTH, type SelectWidth } from "../Select/Select";

export interface PickerFieldProps extends ComponentPropsWithRef<"button"> {
  /** The same widths as Select. */
  width?: SelectWidth;
  /** "files" for the system's own file window: an open folder stands where the arrow of a list would. */
  opens?: "list" | "files";
  /** What is chosen: an EntryChip size="sm". */
  chip?: ReactNode;
  /** What an empty field means or asks for. Shown quietly while there are no children. */
  placeholder?: string;
  /** The value, in one line. Too long, it ends in dots. */
  children?: ReactNode;
}

/** Looks like a Select, and opens something of your own: a Menu in a Popover, a dialog, or the system's file window. */
export function PickerField({ width = "full", opens = "list", chip, placeholder, type = "button", className, children, ...rest }: PickerFieldProps) {
  const empty = children === undefined || children === null || children === false || children === "";
  const Mark = opens === "files" ? FolderOpenIcon : ChevronDownIcon;
  return (
    // The space at the sides is on what is inside: padding on a flex item counts in how much it shrinks, and in a row of
    // filters it must shrink as much as a Select.
    <button
      type={type}
      className={cx(
        "flex h-control items-center gap-2 text-left text-body",
        SELECT_WIDTH[width],
        FIELD_BOX,
        fieldEdge(ariaInvalid(rest["aria-invalid"])),
        className,
      )}
      {...rest}
    >
      {chip && <span className="flex shrink-0 pl-1">{chip}</span>}
      <span className={cx("min-w-0 flex-1 truncate", !chip && "pl-2.5", empty && "text-(--c-input-placeholder)")}>{empty ? placeholder : children}</span>
      <Mark size={16} className="mr-1.75 shrink-0 text-ink-muted" />
    </button>
  );
}
