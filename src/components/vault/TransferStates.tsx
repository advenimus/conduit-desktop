import { BusyState, Card, EmptyState } from "@conduit/design-system";

/** The busy state of the export and import dialogs while they cannot be closed. */
export function WorkingState({ text }: { text: string }) {
  return <BusyState text={text} />;
}

/** The result line and counts the export and import dialogs end on. */
export function ResultSummary({ title, counts }: { title: string; counts: ReadonlyArray<{ value: number; label: string }> }) {
  return (
    <>
      <EmptyState icon="circleCheck" title={title} className="-mb-2" />
      <Card inset="none">
        <dl className="divide-y divide-hairline">
          {counts.map((count) => (
            <div key={count.label} className="flex h-row-lg items-center justify-between gap-3 px-3">
              <dt>{count.label}</dt>
              <dd className="font-medium tabular-nums text-ink">{count.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}
