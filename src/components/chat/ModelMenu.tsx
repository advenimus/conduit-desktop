import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { FloatingBox, Tag, IconSlot, Menu, MenuHeader, MenuItem, MenuSeparator, useLayer, overlapsSessionArea } from "@conduit/design-system";
import EngineLogo from "../ai/EngineLogo";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";
import { flyoutPlace } from "./flyoutPlace";
import { useFreeze } from "../../lib/native-freeze";
import type { ChatProvider } from "../../lib/chatEvents";
import { effortLabel, type ChatEffort } from "../../lib/chatContext";
import {
  EFFORT_HINT,
  MAX_EFFORT_TAG,
  NO_EFFORT,
  PROVIDER_NAMES,
  effortOptions,
  type EffortPart,
  type ModelGroup,
  type ModelRow,
} from "../../../electron/services/chats/chat-model-menu";

export { EFFORT_HINT, PROVIDER_NAMES };
export type { EffortPart, ModelGroup, ModelRow };

type FlyoutId = "effort" | "more" | ChatProvider;

const HOVER_MS = 150;

const noClose = () => undefined;

function ModelItem({ group, row, compact = false, onPick, onHover }: { group: ModelGroup; row: ModelRow; compact?: boolean; onPick: () => void; onHover?: () => void }) {
  const checked = group.checked !== undefined && group.checked === row.value;
  return (
    <MenuItem
      role="menuitemradio"
      checked={checked}
      disabled={row.disabled}
      title={row.description}
      description={compact ? undefined : row.description}
      data-cv-chat-model-option={row.value ?? ""}
      data-provider={group.provider}
      onMouseMove={onHover}
      onSelect={onPick}
    >
      {row.label}
    </MenuItem>
  );
}

function Note({ children, ...rest }: { children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <p className="px-3 pt-0.5 pb-1 text-meta text-ink-muted" {...rest}>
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
    <MenuItem
      aria-haspopup="menu"
      aria-expanded={open}
      data-cv-chat-flyout={id}
      onSelect={noClose}
      // detail 0: Enter or Space, which move into the side menu; a click leaves the pointer where it is.
      onClick={(e: MouseEvent) => onOpen(id, e.detail === 0)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight") return;
        e.preventDefault();
        onOpen(id, true);
      }}
      onMouseMove={() => onHover(id)}
      end={
        <span className="flex items-center gap-2">
          {value && <span className="max-w-28 truncate">{value}</span>}
          <IconSlot icon="chevronRight" size={12} className="shrink-0" />
        </span>
      }
    >
      <span className="flex min-w-0 items-center gap-2">{children}</span>
    </MenuItem>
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
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      const at = flyoutPlace(box, row.getBoundingClientRect().top, size, { width: window.innerWidth, height: window.innerHeight });
      setPos({ left: at.left - box.left, top: at.top - box.top });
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
    <FloatingBox
      ref={panel}
      data-cv-chat-flyout-panel={id}
      onMouseEnter={onPointerIn}
      style={{ position: "absolute", left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: placed ? undefined : "hidden" }}
    >
      <Menu
        aria-label={label}
        autoFocus={false}
        className="max-h-[min(20rem,calc(100vh-1rem))] w-60 overflow-y-auto"
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          if (e.key !== "ArrowLeft") return;
          e.preventDefault();
          onClose(true);
        }}
      >
        {children}
      </Menu>
    </FloatingBox>
  );
}

function EffortItems({ effort, provider, onPick }: { effort: EffortPart | null; provider: ChatProvider; onPick: (level: ChatEffort | null) => void }) {
  if (!effort) return <Note data-cv-chat-effort-note="">{NO_EFFORT}</Note>;
  return (
    <>
      {effortOptions(provider, effort.levels).map((entry) => (
        <MenuItem
          key={entry.value ?? "default"}
          role="menuitemradio"
          checked={entry.value === effort.value}
          disabled={effort.disabled}
          data-cv-chat-effort-option={entry.value ?? ""}
          onSelect={() => onPick(entry.value)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{entry.label}</span>
            {entry.tag === MAX_EFFORT_TAG ? (
              <Tag tone="warning" icon="alertTriangle" data-cv-chat-effort-tag="max">
                {entry.tag}
              </Tag>
            ) : (
              entry.tag && <Tag data-cv-chat-effort-tag="recommended">{entry.tag}</Tag>
            )}
          </span>
        </MenuItem>
      ))}
    </>
  );
}

/**
 * The menu of the model button: the chat's own provider's current models, then Effort, More models
 * and each other provider as rows that open a side menu. Used by a chat's message box and by
 * Settings > Chats and agents > New chats. The first group is the chat's own provider.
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
        className="max-h-[min(26rem,calc(100vh-1rem))] w-72 overflow-y-auto"
        onKeyDown={(e) => {
          if (flyout && ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) setFlyout(null);
        }}
      >
        <div role="group" aria-label={PROVIDER_NAMES[own.provider]}>
          <MenuHeader className="gap-2">
            <EngineLogo type={PROVIDER_ENGINES[own.provider]} size={16} />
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
              <EngineLogo type={PROVIDER_ENGINES[group.provider]} size={16} />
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
