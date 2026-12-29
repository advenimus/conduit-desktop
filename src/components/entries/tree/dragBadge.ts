import { cx } from "@conduit/design-system";

const BADGE = cx(
  "fixed -top-24 -left-24 flex h-control-sm items-center rounded-md px-2 whitespace-nowrap",
  "border border-line-strong bg-overlay text-meta font-medium text-ink tabular-nums",
);

/** Puts "3 items" under the pointer while several rows are dragged. */
export function showDragBadge(transfer: DataTransfer, count: number): void {
  const badge = document.createElement("div");
  badge.textContent = `${count} items`;
  badge.className = BADGE;
  document.body.appendChild(badge);
  transfer.setDragImage(badge, 0, 0);
  // The browser takes its picture of the badge after this event.
  requestAnimationFrame(() => badge.remove());
}
