import type { ComponentPropsWithRef, ReactNode } from "react";
import { CARD_COVER } from "../shared/cover";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { isNumeric } from "../shared/numeric";
import { DISABLED, SHEET } from "../shared/surfaces";

export interface EntryCardProps extends Omit<ComponentPropsWithRef<"button">, "name" | "children"> {
  name: ReactNode;
  /** One quiet line: the address, the vault. Without it the name stands in the middle. */
  description?: ReactNode;
  /** The entry's EntryChip. */
  chip: ReactNode;
  /** One or two IconButton size="sm". They show under the pointer and for the keyboard, over the end of the words, and move nothing. */
  actions?: ReactNode;
}

// Inside the card's line, so that line stays whole.
const ACTIONS = cx(CARD_COVER, "inset-y-px right-px rounded-r-lg bg-sheet pr-2.5 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100");

/** One entry as a small card. The whole card is one button; its actions lie beside that button, never inside it. */
export function EntryCard({ name, description, chip, actions, className, type = "button", ...rest }: EntryCardProps) {
  return (
    <div className={cx("group/entry relative flex min-w-0", className)}>
      <button
        type={type}
        className={cx(
          "flex w-full min-w-0 items-center gap-2.5 rounded-lg py-2.5 pr-3 pl-2.5 text-left select-none focus-ring-outside group-hover/entry:border-line-strong active:bg-selected",
          SHEET,
          COLOR_TRANSITION,
          DISABLED,
        )}
        {...rest}
      >
        {chip}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body font-medium text-ink">{name}</span>
          {description && <span className={cx("truncate text-meta text-ink-muted", isNumeric(description) && "tabular-nums")}>{description}</span>}
        </span>
      </button>
      {actions && <span className={ACTIONS}>{actions}</span>}
    </div>
  );
}
