import type { ReactNode } from "react";
import { cx } from "../components/shared/cx";
import { SHEET, TRAY } from "../components/shared/surfaces";
import { Notes } from "./Notes";
import type { CataloguePage } from "./registry";
import type { Example, Surface } from "./show";

const SURFACE: Readonly<Record<Surface, { fill: string; label: string }>> = {
  canvas: { fill: "bg-canvas [--row-surface:var(--c-canvas)]", label: "On the canvas" },
  tray: { fill: "bg-tray [--row-surface:var(--c-tray)]", label: "On a tray" },
  sheet: { fill: "bg-sheet [--row-surface:var(--c-sheet)]", label: "On a sheet" },
  overlay: { fill: "on-overlay bg-overlay [--row-surface:var(--c-overlay)]", label: "On a dialog or menu" },
  well: { fill: "bg-well [--row-surface:var(--c-well)]", label: "On a well" },
};

function Stage({ surface, labeled, children }: { surface: Surface; labeled: boolean; children: ReactNode }) {
  return (
    <div data-surface={surface} className={cx("flex min-w-0 flex-col items-start gap-4 overflow-x-auto p-5", SURFACE[surface].fill)}>
      {labeled && <span className="text-meta font-medium text-ink-secondary">{SURFACE[surface].label}</span>}
      {children}
    </div>
  );
}

function ExampleHead({ title, note }: Pick<Example, "title" | "note">) {
  return (
    <div className="px-5 py-2.5">
      <h2 className="text-body font-medium text-ink">{title}</h2>
      {note && <p className="max-w-content text-meta text-ink-muted">{note}</p>}
    </div>
  );
}

/** Side by side when there is room for all of them, one under the other when not. */
const SIDE_BY_SIDE: Readonly<Record<number, string>> = {
  2: "@2xl:auto-cols-fr @2xl:grid-flow-col @2xl:divide-x @2xl:divide-y-0",
  3: "@4xl:auto-cols-fr @4xl:grid-flow-col @4xl:divide-x @4xl:divide-y-0",
};

function ExampleCard({ example }: { example: Example }) {
  const { title, note, bare = false, render: Render } = example;
  const surfaces = typeof example.on === "string" ? [example.on] : (example.on ?? (["sheet"] as const));
  if (bare) {
    return (
      <section data-example={title} className="flex flex-col gap-3">
        <div className="-mx-5 -my-2.5">
          <ExampleHead title={title} note={note} />
        </div>
        <Render />
      </section>
    );
  }
  return (
    <section data-example={title} className={cx("@container min-w-0", TRAY)}>
      <ExampleHead title={title} note={note} />
      {/* The sheet's line lies on the tray's own, so the two edges are one. */}
      <div className={cx("-mx-px -mb-px grid divide-y divide-hairline overflow-hidden rounded-lg", SIDE_BY_SIDE[surfaces.length], SHEET)}>
        {surfaces.map((surface) => (
          <Stage key={surface} surface={surface} labeled={surfaces.length > 1}>
            <Render />
          </Stage>
        ))}
      </div>
    </section>
  );
}

/** One page: the part's name, every example, then its notes. */
export function PartPage({ page }: { page: CataloguePage }) {
  return (
    <article data-catalogue-part={page.name} className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 px-8 pb-16 pt-8">
      <div className="mb-1 flex flex-col gap-1">
        <h1 className="text-page font-semibold text-ink">{page.name}</h1>
        <p className="max-w-content text-body text-ink-secondary">{page.show.summary}</p>
      </div>
      {page.show.examples.map((example) => (
        <ExampleCard key={example.title} example={example} />
      ))}
      {page.notes && (
        <section className="mt-3 border-t border-hairline pt-6">
          <Notes source={page.notes} />
        </section>
      )}
    </article>
  );
}
