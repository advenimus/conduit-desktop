import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { PLATE } from "../shared/surfaces";

export interface IconChipProps extends Omit<ComponentPropsWithRef<"span">, "children"> {
  icon: IconSource;
}

/** One quiet 24px drawing in a plain 44px chip. The words beside it say the same, so screen readers skip it. */
export function IconChip({ icon, className, ...rest }: IconChipProps) {
  return (
    <span aria-hidden="true" className={cx("flex size-11 shrink-0 items-center justify-center rounded-lg", PLATE, className)} {...rest}>
      <IconSlot icon={icon} size={24} className="text-ink-muted" />
    </span>
  );
}
