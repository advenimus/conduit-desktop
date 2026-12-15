import type { ReactNode } from "react";
import { SectionHeader } from "../../ui";

interface HomeSectionProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

/** One Home section: a section label over a plain list, no box around it. Rows pull out by their own padding so their icons line up with the label. */
export default function HomeSection({ title, description, actions, children }: HomeSectionProps) {
  return (
    <section data-cv-home-section={title}>
      <SectionHeader title={title} description={description} actions={actions} />
      <div className="-mx-2">{children}</div>
    </section>
  );
}
