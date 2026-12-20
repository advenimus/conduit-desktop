import { EmptyState, Spinner } from "../ui";

/** The busy state of the export and import dialogs while they cannot be closed. */
export function WorkingState({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-8">
      <Spinner size={24} className="text-ink-muted" />
      <p className="text-ink-muted">{text}</p>
    </div>
  );
}

/** The result line and counts the export and import dialogs end on. */
export function ResultSummary({ title, counts }: { title: string; counts: ReadonlyArray<{ value: number; label: string }> }) {
  return (
    <>
      <EmptyState icon="circleCheck" title={title} className="pb-4" />
      <dl>
        {counts.map((count) => (
          <div key={count.label} className="flex h-row-lg items-center justify-between">
            <dt>{count.label}</dt>
            <dd className="tabular-nums text-ink">{count.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
