import { IconSlot } from "../ui";

/** What the provider said, folded away: plain words come first, this is for anyone who wants the rest. */
export default function ErrorDetails({ detail }: { detail: string }) {
  return (
    <details data-cv-chat-error-details="" className="group text-meta text-ink-muted">
      <summary className="flex h-6 w-fit cursor-pointer list-none items-center gap-1 rounded-md px-1 transition-[color,background-color] duration-100 hover:bg-hover hover:text-ink-secondary">
        <IconSlot icon="chevronRight" size={12} className="transition-transform duration-100 group-open:rotate-90" />
        Details
      </summary>
      <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-code p-3 text-left font-mono text-meta text-ink-secondary allow-select">
        {detail}
      </pre>
    </details>
  );
}
