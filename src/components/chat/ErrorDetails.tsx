/** What the provider said, folded away: plain words come first, this is for anyone who wants the rest. */
export default function ErrorDetails({ detail }: { detail: string }) {
  return (
    <details data-cv-chat-error-details="" className="group mt-1 text-meta text-ink-muted">
      <summary className="inline-block cursor-pointer list-none rounded text-ink-muted hover:text-ink-secondary">
        <span className="underline decoration-dotted underline-offset-2 group-open:no-underline">Details</span>
      </summary>
      <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere rounded border border-card-border bg-well px-2 py-1.5 text-left font-mono text-meta text-ink-muted">
        {detail}
      </pre>
    </details>
  );
}
