import { Fact, type FactProps } from "@conduit/design-system";

/** One fact of the entry page, in its FactList; `mono` for machine values (hosts, usernames, codes). */
export function DetailRow(props: FactProps) {
  return <Fact data-cv-detail-row="" {...props} />;
}
