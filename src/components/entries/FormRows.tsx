import type { ReactNode } from "react";

/**
 * Settings rows straight on the dialog, between the same edges as its fields. The outer rows' own
 * space is taken back, so a page of rows starts and ends where a page of fields does.
 */
export default function FormRows({ children }: { children: ReactNode }) {
  return (
    <div className="flow-root">
      <div className="-my-3">{children}</div>
    </div>
  );
}
