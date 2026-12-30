import type { ReactNode } from "react";
import { Spinner } from "@conduit/design-system";

/** What a sync dialog is doing right now, in the first line of its text. */
export default function BusyLine({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-ink">
      <span className="flex h-5 shrink-0 items-center text-link">
        <Spinner />
      </span>
      <span className="min-w-0 wrap-break-word">{children}</span>
    </div>
  );
}
