import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { SectionHeader } from "../ui";

interface SettingsSectionProps extends Omit<ComponentPropsWithoutRef<"section">, "title"> {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

/** One titled group of rows on a Settings page. */
export function SettingsSection({ title, description, actions, children, ...rest }: SettingsSectionProps) {
  return (
    <section {...rest}>
      <SectionHeader title={title} description={description} actions={actions} />
      {children}
    </section>
  );
}

/**
 * Buttons on the right of a SettingsRow's title line, passed as its titleAside. Not the row's toggle
 * slot: that makes the title a <label> for the control, and a label would press a button.
 */
export function RowActions({ children }: { children: ReactNode }) {
  return <span className="ml-auto flex shrink-0 items-center gap-2">{children}</span>;
}
