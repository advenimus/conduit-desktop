import { IconSlot } from "@conduit/design-system";

/** The arrow before the words of a row that opens; it turns with the row's own `group` element. */
export default function FoldArrow() {
  return (
    <span className="flex h-5 w-4 shrink-0 items-center justify-center text-ink-muted">
      <IconSlot icon="chevronRight" size={12} className="transition-transform group-open:rotate-90" />
    </span>
  );
}
