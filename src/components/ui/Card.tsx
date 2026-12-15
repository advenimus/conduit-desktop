import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

/** A raised container: one surface step above the page, a hairline border, 10px radius, 16px padding. */
export function Card({ className, ...rest }: ComponentPropsWithRef<"div">) {
  return <div className={cx("rounded-lg border border-card-border bg-overlay p-4", className)} {...rest} />;
}
