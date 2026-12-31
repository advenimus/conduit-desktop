import type { ReactNode } from "react";
import { cx, EntryChip, IconSlot, type EntryChipType, type IconSource } from "@conduit/design-system";
import { useSessionFace } from "./useSessionFace";

const CHIP_TYPES: ReadonlySet<string> = new Set<EntryChipType>(["ssh", "rdp", "vnc", "web", "command"]);

interface SessionPageProps {
  sessionId: string;
  /** A line moves around the chip. Only while a connection is being made. */
  connecting?: boolean;
  className?: string;
  /** False over a web page's frozen picture, which shows through. */
  surface?: boolean;
  children: ReactNode;
}

/**
 * What a session shows instead of its screen: whose it is, then what is going on. The chip keeps its place
 * from one such page to the next, however much is said under it.
 */
export function SessionPage({ sessionId, connecting = false, className = "h-full w-full", surface = true, children }: SessionPageProps) {
  const { name, kind, icon, color, address } = useSessionFace(sessionId);
  return (
    <div className={cx("flex min-w-0 flex-col items-center overflow-y-auto px-6 pb-6 text-center", surface && "bg-sheet", className)}>
      <div className="min-h-6 shrink basis-1/3" />
      <EntryChip size="lg" type={CHIP_TYPES.has(kind) ? (kind as EntryChipType) : undefined} icon={icon} color={color} connecting={connecting} className="mb-3" />
      {name && <div className="max-w-md shrink-0 text-heading font-semibold text-balance text-ink wrap-anywhere">{name}</div>}
      {address && <div className="max-w-md shrink-0 text-meta text-ink-muted tabular-nums wrap-anywhere">{address}</div>}
      <div className="mt-5 flex w-full shrink-0 flex-col items-center">{children}</div>
    </div>
  );
}

const TITLE_TONE = { danger: "text-danger", warning: "text-warning", neutral: "text-ink" } as const;

/** What happened, in a few words, with its mark. */
export function SessionPageTitle({ as: Element = "div", tone, icon, children }: { as?: "div" | "h2"; tone: keyof typeof TITLE_TONE; icon?: IconSource; children: ReactNode }) {
  return (
    <Element className={cx("mb-1 flex items-center gap-1.5 text-body font-semibold", TITLE_TONE[tone])}>
      {icon && <IconSlot icon={icon} className="shrink-0" />}
      {children}
    </Element>
  );
}

interface SessionConnectingProps extends Pick<SessionPageProps, "sessionId" | "className" | "surface"> {
  /** Said instead of "Connecting to web-01...". */
  text?: string;
  detail?: string;
}

export function SessionConnecting({ sessionId, text, detail, className, surface }: SessionConnectingProps) {
  const { name, reconnecting } = useSessionFace(sessionId);
  return (
    <SessionPage sessionId={sessionId} connecting className={className} surface={surface}>
      <div className="max-w-md text-body text-balance text-ink-secondary wrap-anywhere">{text ?? `${reconnecting ? "Reconnecting" : "Connecting"} to ${name}...`}</div>
      {detail && <div className="mt-1 max-w-md text-meta text-balance text-ink-muted wrap-anywhere">{detail}</div>}
    </SessionPage>
  );
}

interface SessionErrorProps extends Pick<SessionPageProps, "sessionId" | "className" | "surface"> {
  title?: string;
  message: string;
  /** The error as the other side worded it, under a friendlier message. */
  raw?: string | null;
  /** What to do about it, such as a Callout. */
  notice?: ReactNode;
  actions?: ReactNode;
}

export function SessionError({ sessionId, title = "Connection error", message, raw, notice, actions, className, surface }: SessionErrorProps) {
  return (
    <SessionPage sessionId={sessionId} className={className} surface={surface}>
      <SessionPageTitle tone="danger" icon="circleX">{title}</SessionPageTitle>
      <div className="allow-select max-w-md text-body text-balance text-ink-secondary wrap-anywhere">{message}</div>
      {raw && <div className="allow-select mt-2 max-w-md whitespace-pre-line font-mono text-meta text-ink-muted wrap-anywhere">{raw}</div>}
      {notice && <div className="mt-5 w-full max-w-md text-left">{notice}</div>}
      {actions && <div className="mt-5 flex flex-wrap justify-center gap-2">{actions}</div>}
    </SessionPage>
  );
}
