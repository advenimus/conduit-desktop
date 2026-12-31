import { SectionHeader, type SectionHeaderProps } from "@conduit/design-system";

/** The head of a group of rows: its name, and how many it holds at the right. */
export function GroupHeading({ title, count, ...countProps }: { title: string; count: number } & Omit<NonNullable<SectionHeaderProps["countProps"]>, "title">) {
  return <SectionHeader on="rows" title={title} count={count} countProps={countProps} spacing="none" className="mt-3" />;
}
