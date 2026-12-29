import type { ReactNode } from "react";

interface ReviewBlockProps {
  title: string;
  /** Quiet words at the end of the title's line, such as "2 versions". */
  meta?: ReactNode;
  children: ReactNode;
}

/** One thing to decide: its title over the words and answers. It has no box of its own, since each version in it is one. */
export default function ReviewBlock({ title, meta, children }: ReviewBlockProps) {
  return (
    <section data-cv-review-field="">
      <div className="flex items-baseline justify-between gap-3">
        <h4 data-cv-review-field-label="" className="min-w-0 text-body font-semibold text-ink wrap-break-word">
          {title}
        </h4>
        {meta && <span className="shrink-0 text-meta text-ink-muted tabular-nums">{meta}</span>}
      </div>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}
