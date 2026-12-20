import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { EmptyState, SectionHeader } from "../ui";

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

/** An empty section's one muted line, spaced like a row and lined up with the row titles. */
export function SettingsEmpty({ title }: { title: ReactNode }) {
  return (
    <div className="py-2">
      <EmptyState compact flush title={title} />
    </div>
  );
}
