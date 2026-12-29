import { useId, type ReactNode } from "react";
import { ListRow, SectionHeader, Tray, TraySheet } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";

/** A titled group of rows in a sync dialog: a tray card whose title wraps, since these titles are sentences. */
export default function TitledList({ title, children }: { title: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <Tray>
        <SectionHeader on="tray" titleId={titleId} title={title} />
        <TraySheet inset="none">
          <div className="max-h-48 overflow-y-auto p-1">{children}</div>
        </TraySheet>
      </Tray>
    </section>
  );
}

/** One item's name on a row of its own, cut with a tooltip when it does not fit. */
export function NameRow({ children }: { children: string }) {
  return (
    <ListRow>
      <span className="block truncate text-ink" onPointerEnter={titleWhenCut}>
        {children}
      </span>
    </ListRow>
  );
}
