import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { IconSlot, Menu, MenuHeader, MenuSeparator, cx } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import type { ChatProvider } from "../../lib/chatEvents";
import { effortLabel, type ChatEffort } from "../../lib/chatContext";

export const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
export const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;

/** One model in the menu; `value` null is the provider's own default. */
export interface ModelRow {
  value: string | null;
  label: string;
  description?: string;
  disabled?: boolean;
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
  /** A "Default" chip for the provider's own default, when the provider has one. */
  offersDefault: boolean;
  value: ChatEffort | null;
  disabled?: boolean;
}

const EFFORT_CHIP = "[data-cv-chat-effort-option]";

function Check({ on }: { on: boolean }) {
  return <span className="flex w-4 shrink-0 justify-center text-accent">{on && <IconSlot icon="check" size={12} />}</span>;
}

function Row({ group, row, onPick }: { group: ModelGroup; row: ModelRow; onPick: () => void }) {
  const checked = group.checked !== undefined && group.checked === row.value;
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      tabIndex={-1}
      disabled={row.disabled}
      data-cv-chat-model-option={row.value ?? ""}
      data-provider={group.provider}
      onClick={onPick}
      onMouseEnter={(e) => {
        if (!e.currentTarget.disabled) e.currentTarget.focus();
      }}
      className={cx(
        "mx-1 flex w-[calc(100%-8px)] items-start gap-2 rounded-md px-2 py-1 text-left disabled:opacity-40",
        "focus:bg-(--c-menu-selection-bg) focus:outline focus:outline-1 focus:-outline-offset-1 focus:outline-(--c-menu-selection-border)",
      )}
    >
      <Check on={checked} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-ink">{row.label}</span>
        {row.description && <span className="block truncate text-meta text-ink-muted">{row.description}</span>}
      </span>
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

function EffortChips({ effort, onPick }: { effort: EffortPart; onPick: (level: ChatEffort | null) => void }) {
  const chips: Array<{ value: ChatEffort | null; label: string }> = [
    ...(effort.offersDefault ? [{ value: null, label: "Default" }] : []),
    ...effort.levels.map((level) => ({ value: level, label: effortLabel(level) })),
  ];
  return (
    <div role="group" aria-label="Effort" className="flex flex-wrap gap-1 px-3 pt-0.5 pb-1.5">
      {chips.map((chip) => {
        const checked = chip.value === effort.value;
        return (
          <button
            key={chip.value ?? "default"}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            tabIndex={-1}
            disabled={effort.disabled}
            data-cv-chat-effort-option={chip.value ?? ""}
            onClick={() => onPick(chip.value)}
            className={cx(
              "h-6 rounded-full border px-2.5 text-label disabled:opacity-40",
              "focus:outline focus:outline-1 focus:outline-offset-1 focus:outline-(--c-menu-selection-border)",
              checked ? "border-accent bg-selected-inactive font-medium text-ink" : "border-card-border text-ink-secondary hover:bg-hover",
            )}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}

/** Left and Right move between the effort chips; Up, Down, Home and End are the Menu's own. */
function moveAcrossChips(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const chip = (e.target as Element).closest(EFFORT_CHIP);
  const row = chip?.parentElement;
  if (!chip || !row) return;
  const chips = Array.from(row.querySelectorAll<HTMLElement>(EFFORT_CHIP)).filter((c) => !c.hasAttribute("disabled"));
  const at = chips.indexOf(chip as HTMLElement);
  const next = e.key === "ArrowLeft" ? at - 1 : at + 1;
  if (next < 0 || next >= chips.length) return;
  e.preventDefault();
  chips[next].focus();
}

/**
 * The menu of the model button: each provider's models with a line on each, then the effort of the
 * model picked. Used by a chat's message box and by Settings > AI > New chats.
 */
export default function ModelMenu({ groups, effort, effortNote, onPickModel, onPickEffort }: {
  groups: readonly ModelGroup[];
  /** Null: the model takes no effort. */
  effort: EffortPart | null;
  effortNote?: string | null;
  onPickModel: (provider: ChatProvider, model: string | null) => void;
  onPickEffort: (effort: ChatEffort | null) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = menu.current;
    const ticked = root?.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]:not([disabled])");
    (ticked ?? root?.querySelector<HTMLElement>("[role=menuitemradio]:not([disabled])"))?.focus();
    // Only on open: a later render must not pull focus back.
  }, []);
  return (
    <Menu ref={menu} autoFocus={false} aria-label="Model and effort" data-cv-chat-model-menu="" className="w-72" onKeyDown={moveAcrossChips}>
      {groups.map((group, i) => (
        <div key={group.provider} role="group" aria-label={PROVIDER_NAMES[group.provider]}>
          {i > 0 && <MenuSeparator />}
          <MenuHeader className="gap-1.5">
            <EngineLogo type={ENGINE_TYPES[group.provider]} size={12} />
            {PROVIDER_NAMES[group.provider]}
          </MenuHeader>
          {group.rows.map((row) => (
            <Row key={row.value ?? ""} group={group} row={row} onPick={() => onPickModel(group.provider, row.value)} />
          ))}
          {group.note && <Note data-cv-chat-model-note={group.provider}>{group.note}</Note>}
          {group.signIn && <Note data-cv-chat-sign-in="">Signed in with {group.signIn}</Note>}
        </div>
      ))}
      <MenuSeparator />
      <MenuHeader>Effort</MenuHeader>
      {effort ? <EffortChips effort={effort} onPick={onPickEffort} /> : null}
      {(effortNote || !effort) && <Note data-cv-chat-effort-note="">{effortNote ?? "This model has no effort setting."}</Note>}
    </Menu>
  );
}
