import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";
import { FLOATING } from "../shared/surfaces";

export type FloatingBoxProps = ComponentPropsWithRef<"div">;

/** The box of a menu or a message, for something that floats and that its screen puts in place itself. */
export function FloatingBox({ className, ...rest }: FloatingBoxProps) {
  return <div className={cx(FLOATING, className)} {...rest} />;
}
