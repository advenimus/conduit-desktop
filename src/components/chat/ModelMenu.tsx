import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { Badge, IconSlot, Menu, MenuHeader, MenuSeparator, cx, useLayer } from "../ui";
import { overlapsSessionArea } from "../ui/Popover";
import EngineLogo from "../ai/EngineLogo";
import { useFreeze } from "../../lib/native-freeze";
import type { ChatProvider } from "../../lib/chatEvents";
import { defaultEffort, effortLabel, type ChatEffort } from "../../lib/chatContext";

export const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
export const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;

/** One model in the menu; `value` null is the provider's own default. */
export interface ModelRow {
  value: string | null;
  label: string;
  description?: string;
  disabled?: boolean;
  /** An older model, listed under "More models". */
  more?: boolean;
}

export interface ModelGroup {
  provider: ChatProvider;
  rows: readonly ModelRow[];
  /** The row ticked; undefined: none in this group. */
  checked?: string | null;
  /** A line under the group, for example why its models do not change. */
  note?: string | null;
  signIn?: string | null;
}

export interface EffortPart {
  levels: readonly ChatEffort[];
  /** A "Default" entry for the provider's own default, when the provider has one. */
  offersDefault: boolean;
  value: ChatEffort | null;
  disabled?: boolean;
}

export const EFFORT_HINT = "Higher effort means more thorough answers, but takes longer and uses your limits faster.";
const NO_EFFORT = "This model has no effort setting.";

type FlyoutId = "effort" | "more" | ChatProvider;

const EDGE = 8;
const GAP = 4;
const MENU_PAD = 4;
const HOVER_MS = 150;

const ITEM = cx(
  "mx-1 flex w-[calc(100%-8px)] items-center gap-2 rounded-md px-2 text-left disabled:opacity-40",
  "focus:bg-(--c-menu-selection-bg) focus:outline focus:outline-1 focus:-outline-offset-1 focus:outline-(--c-menu-selection-border)",
);

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

function Check({ on }: { on: boolean }) {
  return <span className="flex w-4 shrink-0 justify-center text-accent">{on && <IconSlot icon="check" size={14} />}</span>;
}

function ModelItem({ group, row, compact = false, onPick, onHover }: { group: ModelGroup; row: ModelRow; compact?: boolean; onPick: () => void; onHover?: () => void }) {
  const checked = group.checked !== undefined && group.checked === row.value;
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      tabIndex={-1}
      disabled={row.disabled}
      title={row.description}
      data-cv-chat-model-option={row.value ?? ""}
      data-provider={group.provider}
      onClick={onPick}
      onMouseEnter={(e) => {
        if (!e.currentTarget.disabled) e.currentTarget.focus();
        onHover?.();
      }}
      className={cx(ITEM, compact ? "h-7" : "py-1")}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-ink">{row.label}</span>
        {!compact && row.description && <span className="block truncate text-meta text-ink-muted">{row.description}</span>}
      </span>
      <Check on={checked} />
    </button>
  );
}

function Note({ children, ...rest }: { children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <p className="px-3 pt-0.5 pb-1 text-meta text-ink-faint" {...rest}>
      {children}
    </p>
  );
}

/** A row that opens a side menu: on hover, click, Enter, Space or Right. */
function FlyoutTrigger({ id, open, value, onOpen, onHover, children }: {
  id: FlyoutId;
  open: boolean;
  value?: string | null;
  onOpen: (id: FlyoutId, focusInside: boolean) => void;
  onHover: (id: FlyoutId) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={open}
      tabIndex={-1}
      data-cv-chat-flyout={id}
      // detail 0: Enter or Space, which move into the side menu; a click leaves the pointer where it is.
      onClick={(e: MouseEvent) => onOpen(id, e.detail === 0)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight") return;
        e.preventDefault();
        onOpen(id, true);
      }}
      onMouseEnter={(e) => {
        e.currentTarget.focus();
        onHover(id);
      }}
      className={cx(ITEM, "h-7 text-body text-ink", open && "bg-(--c-menu-selection-bg)")}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{children}</span>
      {value && <span className="max-w-28 shrink-0 truncate text-ink-muted">{value}</span>}
      <IconSlot icon="chevronRight" size={12} className="shrink-0 text-ink-faint" />
    </button>
  );
}

/**
 * The side menu of a trigger row, beside the main menu: on the right when it fits, else on the left,
 * and always inside the window. Left and Escape close it and go back to its row.
 */
function Flyout({ id, label, rootRef, focusInside, onClose, onPointerIn, children }: {
  id: FlyoutId;
  label: string;
  rootRef: RefObject<HTMLDivElement | null>;
  focusInside: boolean;
  onClose: (backToRow: boolean) => void;
  onPointerIn: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [overSessionArea, setOverSessionArea] = useState(false);
  useFreeze(overSessionArea, "popover");
  useLayer({ ref: panel, onEscape: () => onClose(true) });

  useLayoutEffect(() => {
    const place = () => {
      const el = panel.current;
      const root = rootRef.current;
      const row = root?.querySelector(`[data-cv-chat-flyout="${id}"]`);
      if (!el || !root || !row) return;
      const box = root.getBoundingClientRect();
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      const roomRight = window.innerWidth - EDGE - GAP - box.right;
      const roomLeft = box.left - GAP - EDGE;
      const x = roomRight >= width || roomRight >= roomLeft ? box.right + GAP : box.left - GAP - width;
      const left = clamp(x, EDGE, window.innerWidth - EDGE - width);
      const top = clamp(row.getBoundingClientRect().top - MENU_PAD, EDGE, window.innerHeight - EDGE - height);
      setPos({ left: left - box.left, top: top - box.top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [id, rootRef]);

  const placed = pos !== null;
  useLayoutEffect(() => {
    const el = panel.current;
    if (!placed || !el) return;
    setOverSessionArea(overlapsSessionArea(el));
    if (!focusInside) return;
    const ticked = el.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]:not([disabled])");
    (ticked ?? el.querySelector<HTMLElement>("[role=menuitemradio]:not([disabled])"))?.focus();
    // Once, when it is first placed: a later render must not pull focus back.
  }, [placed]);

  return (
    <div
      ref={panel}
      data-cv-chat-flyout-panel={id}
      onMouseEnter={onPointerIn}
      style={{ position: "absolute", left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: placed ? undefined : "hidden" }}
      className="rounded-lg border border-overlay-border bg-overlay text-ink shadow-overlay"
    >
      <Menu
        aria-label={label}
        autoFocus={false}
        className="max-h-[min(20rem,calc(100vh-16px))] w-60 overflow-y-auto"
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key !== "ArrowLeft") return;
          e.preventDefault();
          onClose(true);
        }}
      >
        {children}
      </Menu>
    </div>
  );
}

function EffortItems({ effort, provider, onPick }: { effort: EffortPart | null; provider: ChatProvider; onPick: (level: ChatEffort | null) => void }) {
  if (!effort) return <Note data-cv-chat-effort-note="">{NO_EFFORT}</Note>;
  const recommended = defaultEffort(provider);
  const entries: Array<{ value: ChatEffort | null; label: string }> = [
    ...(effort.offersDefault ? [{ value: null, label: "Default" }] : []),
    ...effort.levels.map((level) => ({ value: level, label: effortLabel(level) })),
  ];
  return (
    <>
      {entries.map((entry) => (
        <button
          key={entry.value ?? "default"}
          type="button"
          role="menuitemradio"
          aria-checked={entry.value === effort.value}
          tabIndex={-1}
          disabled={effort.disabled}
          data-cv-chat-effort-option={entry.value ?? ""}
          onClick={() => onPick(entry.value)}
          onMouseEnter={(e) => {
            if (!e.currentTarget.disabled) e.currentTarget.focus();
          }}
          className={cx(ITEM, "h-7")}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="truncate text-body text-ink">{entry.label}</span>
            {entry.value === recommended && <Badge data-cv-chat-effort-tag="recommended">Recommended</Badge>}
            {entry.value === "max" && (
              <Badge tone="warning" icon="alertTriangle" data-cv-chat-effort-tag="max">
                Uses limits fastest
              </Badge>
            )}
          </span>
          <Check on={entry.value === effort.value} />
        </button>
      ))}
    </>
  );
}

/**
 * The menu of the model button: the chat's own provider's current models, then Effort, More models
 * and each other provider as rows that open a side menu. Used by a chat's message box and by
 * Settings > AI > New chats. The first group is the chat's own provider.
 */
export default function ModelMenu({ groups, effort, onPickModel, onPickEffort }: {
  groups: readonly ModelGroup[];
  /** Null: the model takes no effort. */
  effort: EffortPart | null;
  onPickModel: (provider: ChatProvider, model: string | null) => void;
  onPickEffort: (effort: ChatEffort | null) => void;
}) {
  const [own, ...others] = groups;
  const current = own.rows.filter((r) => !r.more);
  const older = own.rows.filter((r) => r.more);
  const olderTicked = older.find((r) => own.checked !== undefined && own.checked === r.value);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [flyout, setFlyout] = useState<{ id: FlyoutId; focusInside: boolean } | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    const m = menu.current;
    const ticked = m?.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]:not([disabled])");
    const holder = olderTicked ? m?.querySelector<HTMLElement>('[data-cv-chat-flyout="more"]') : null;
    (ticked ?? holder ?? m?.querySelector<HTMLElement>("[role=menuitemradio]:not([disabled]), [role=menuitem]"))?.focus();
    // Only on open: a later render must not pull focus back.
  }, []);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const open = (id: FlyoutId, focusInside: boolean) => {
    window.clearTimeout(hoverTimer.current);
    setFlyout({ id, focusInside });
  };
  const hover = (id: FlyoutId | null) => {
    window.clearTimeout(hoverTimer.current);
    if ((flyout?.id ?? null) === id) return;
    hoverTimer.current = window.setTimeout(() => setFlyout(id === null ? null : { id, focusInside: false }), HOVER_MS);
  };
  const close = (backToRow: boolean) => {
    const id = flyout?.id;
    setFlyout(null);
    if (backToRow && id) menu.current?.querySelector<HTMLElement>(`[data-cv-chat-flyout="${id}"]`)?.focus();
  };
  const trigger = (id: FlyoutId) => ({ id, open: flyout?.id === id, onOpen: open, onHover: hover });
  const other = others.find((g) => g.provider === flyout?.id);

  return (
    <div ref={root} className="relative">
      <Menu
        ref={menu}
        autoFocus={false}
        aria-label="Model and effort"
        data-cv-chat-model-menu=""
        className="max-h-[min(26rem,calc(100vh-16px))] w-72 overflow-y-auto"
        onKeyDown={(e) => {
          if (flyout && ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) setFlyout(null);
        }}
      >
        <div role="group" aria-label={PROVIDER_NAMES[own.provider]}>
          <MenuHeader className="gap-1.5">
            <EngineLogo type={ENGINE_TYPES[own.provider]} size={12} />
            {PROVIDER_NAMES[own.provider]}
          </MenuHeader>
          {current.map((row) => (
            <ModelItem key={row.value ?? ""} group={own} row={row} onPick={() => onPickModel(own.provider, row.value)} onHover={() => hover(null)} />
          ))}
          {own.note && <Note data-cv-chat-model-note={own.provider}>{own.note}</Note>}
        </div>
        <MenuSeparator />
        <FlyoutTrigger {...trigger("effort")} value={effort ? (effort.value === null ? "Default" : effortLabel(effort.value)) : "None"}>
          Effort
        </FlyoutTrigger>
        {older.length > 0 && (
          <FlyoutTrigger {...trigger("more")} value={olderTicked?.label}>
            More models
          </FlyoutTrigger>
        )}
        {others.length > 0 && <MenuSeparator />}
        {others.map((group) => (
          <FlyoutTrigger key={group.provider} {...trigger(group.provider)}>
            <span aria-hidden className="flex shrink-0">
              <EngineLogo type={ENGINE_TYPES[group.provider]} size={12} />
            </span>
            {PROVIDER_NAMES[group.provider]}
          </FlyoutTrigger>
        ))}
        {own.signIn && <Note data-cv-chat-sign-in="">Signed in with {own.signIn}</Note>}
      </Menu>
      {flyout && (
        <Flyout
          key={flyout.id}
          id={flyout.id}
          label={flyout.id === "effort" ? "Effort" : flyout.id === "more" ? "More models" : PROVIDER_NAMES[flyout.id]}
          rootRef={root}
          focusInside={flyout.focusInside}
          onClose={close}
          onPointerIn={() => window.clearTimeout(hoverTimer.current)}
        >
          {flyout.id === "effort" && (
            <>
              <p className="px-3 pt-1 pb-1.5 text-meta text-ink-muted">{EFFORT_HINT}</p>
              <EffortItems effort={effort} provider={own.provider} onPick={onPickEffort} />
            </>
          )}
          {flyout.id === "more" && older.map((row) => <ModelItem key={row.value ?? ""} group={own} row={row} compact onPick={() => onPickModel(own.provider, row.value)} />)}
          {other && (
            <div role="group" aria-label={PROVIDER_NAMES[other.provider]}>
              {other.rows.map((row) => (
                <ModelItem key={row.value ?? ""} group={other} row={row} onPick={() => onPickModel(other.provider, row.value)} />
              ))}
              {other.note && <Note data-cv-chat-model-note={other.provider}>{other.note}</Note>}
            </div>
          )}
        </Flyout>
      )}
    </div>
  );
}
