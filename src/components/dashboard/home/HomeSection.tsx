import { useId, type ReactNode } from "react";
import { cx, Tray, TrayHead, TraySheet } from "@conduit/design-system";
import { useArrive } from "./arrive";

interface HomeSectionProps {
  title: string;
  /** The heading is only read out, for a section that explains itself. */
  titleHidden?: boolean;
  /** Small controls on the right of the heading. */
  actions?: ReactNode;
  children: ReactNode;
}

/** One Home section on the page itself: a heading over cards or notices. */
export default function HomeSection({ title, titleHidden = false, actions, children }: HomeSectionProps) {
  const id = useId();
  const arrive = useArrive();
  return (
    <section data-cv-home-section={title} aria-labelledby={id} {...arrive}>
      <div className={titleHidden ? "sr-only" : "mb-2.5 flex h-5 items-center gap-2"}>
        <h3 id={id} className="min-w-0 flex-1 truncate text-body font-semibold text-ink">
          {title}
        </h3>
        {/* Controls are taller than the heading and must not make the space around it larger. */}
        {actions && <div className="-my-1 flex shrink-0 items-center">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

interface HomeTrayProps {
  title: string;
  /** What the section holds, as the title's tip. */
  hint?: string;
  /** Quiet words beside the title. */
  meta?: ReactNode;
  actions?: ReactNode;
  /** It stands in a row with another one, which arrives as one block. */
  inRow?: boolean;
  children: ReactNode;
}

/** One Home section as a tray card. Two in a row are equally high, whichever has more rows. */
export function HomeTray({ title, hint, meta, actions, inRow = false, children }: HomeTrayProps) {
  const id = useId();
  const { className, style } = useArrive();
  return (
    <section data-cv-home-section={title} aria-labelledby={id} className={cx("flex min-w-0 flex-col", !inRow && className)} style={inRow ? undefined : style}>
      <Tray className="flex flex-1 flex-col">
        <TrayHead title={hint ? <span title={hint}>{title}</span> : title} titleId={id} meta={meta} actions={actions} />
        <TraySheet className="flex-1">{children}</TraySheet>
      </Tray>
    </section>
  );
}
