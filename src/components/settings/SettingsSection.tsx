import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { EmptyState, SectionHeader, Tray, TraySheet } from "@conduit/design-system";

/** "rows" for SettingsRow and SettingsEmpty, which bring their own space above and below; "text" for words, fields and buttons. */
type SheetContent = "rows" | "text";

const SHEET_PADDING: Readonly<Record<SheetContent, string>> = { rows: "px-3", text: "p-3" };

interface SettingsSectionProps extends Omit<ComponentPropsWithoutRef<"section">, "title"> {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  content?: SheetContent;
}

/** One titled group on a Settings page, as a tray card: its words in the tray, its rows on the sheet. */
export function SettingsSection({ title, description, actions, content = "rows", children, ...rest }: SettingsSectionProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} {...rest}>
      <Tray>
        <SectionHeader on="tray" titleId={titleId} title={title} description={description} actions={actions} />
        <TraySheet inset="none">
          <div className={SHEET_PADDING[content]}>{children}</div>
        </TraySheet>
      </Tray>
    </section>
  );
}

interface SettingsSheetProps extends ComponentPropsWithoutRef<"div"> {
  content?: SheetContent;
}

/** A group of rows without a title of its own: the sheet alone, as wide as a tray card. */
export function SettingsSheet({ content = "rows", children, ...rest }: SettingsSheetProps) {
  return (
    // A TraySheet reaches 1px over the tray it lies on; here there is none.
    <div className="px-px pb-px">
      <TraySheet inset="none" {...rest}>
        <div className={SHEET_PADDING[content]}>{children}</div>
      </TraySheet>
    </div>
  );
}

/** An empty section's one muted line, spaced like a row and lined up with the row titles. */
export function SettingsEmpty({ title }: { title: ReactNode }) {
  return (
    <div className="py-2">
      <EmptyState compact flush title={title} />
    </div>
  );
}
