import { useRef, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon, UsersIcon } from "@conduit/design-system/icons";
import { Button, COLOR_TRANSITION, IconButton, Tag, Tray, TraySheet, cx } from "@conduit/design-system";
import type { PanelVault } from "./panel-vaults";
import type { VaultLockReason } from "../../stores/open-vault-list";
import { INDICATOR_TEXT } from "../../lib/startup-vault-copy";
import { useCompactTags } from "./useCompactTags";

const SOFT_LOCK_TEXT: Readonly<Record<VaultLockReason, string>> = {
  open_elsewhere: "Open on another device",
  not_owner: "Owned by another account",
  update_required: "Needs an app update",
};

interface VaultSectionProps {
  vault: PanelVault;
  collapsed: boolean;
  onToggle: () => void;
  onLock: () => void;
  onUnlock: () => void;
  /** This computer unlocks the vault by itself at start. */
  autoUnlock?: boolean;
  /** The vault opens when Conduit starts. */
  startup?: boolean;
  /** An open vault's second line: "19 entries, 2 open". */
  count?: ReactNode;
  /** A note under the name, such as "Changes not yet synced". */
  note?: ReactNode;
  /** Agents may use this vault without asking the user to unlock it. */
  trusted?: boolean;
  /** A team vault's team admin allows agent trust. */
  teamTrustAllowed?: boolean;
  /** Asks for the master password to trust the vault. */
  onTrust?: () => void;
  /** Ends trust at once, no password. */
  onRemoveTrust?: () => void;
  /** Opens a team vault's members, folder access and activity; team vaults only. */
  onSettings?: () => void;
  /** Opens the vault's menu at a point (right-click), or under the "..." button (anchorRight). */
  onMenu?: (x: number, y: number, anchorRight: boolean) => void;
  /** A team vault's sync state in words. A state that needs attention shows as a note under the name. */
  sync?: { text: string; attention: boolean };
  /** The vault's tree; only drawn while it is open and expanded. */
  children?: ReactNode;
}

/** Lines the note row up under the name: button padding, chevron and gap. */
const NOTES_INDENT = "pl-7";

/** With the head's 4px above and below, a head of two lines is 52px high and one of a name alone 36px. */
const LINE = { count: "min-h-11", nameOnly: "min-h-7" } as const;

/** A button around a Tag: no box of its own, a focus ring the size of the tag. */
const TAG_BUTTON = "inline-flex shrink-0 rounded transition-opacity hover:opacity-80";

/** Actions the vault menu also has: shown while the pointer or focus is on the head, so the name keeps their room at rest. */
const HEAD_HOVER_ONLY = "hidden group-hover:flex group-focus-within:flex";

const TEAM_TITLE = "Team vault";
const STARTUP_TITLE = "Startup: opens when Conduit starts. Change it from this vault's menu.";
const TRUSTED_TITLE = "Trusted: agents may use this vault without asking you to unlock it. Click to stop trusting it.";
const NOT_TRUSTED_TITLE = "Agents must ask you to unlock this vault, which is the safe default. Click to let agents use it without asking.";

type TrustKind = "trusted" | "untrusted" | "";

/** Trusted shows on every trusted vault; "Agents ask first" only where trust can be granted now (an open personal vault, or a team vault its admin allows). */
function trustKind(vault: PanelVault, trusted: boolean, teamTrustAllowed: boolean, onTrust?: () => void): TrustKind {
  if (trusted) return "trusted";
  const grantable = vault.kind === "personal" || teamTrustAllowed;
  return grantable && vault.state === "open" && onTrust ? "untrusted" : "";
}

interface TrustMarkProps {
  kind: TrustKind;
  compactWord: string;
  onTrust?: () => void;
  onRemoveTrust?: () => void;
}

function TrustMark({ kind, compactWord, onTrust, onRemoveTrust }: TrustMarkProps) {
  if (kind === "trusted") {
    return (
      <span data-cv-vault-trust="trusted" className="contents">
        <button type="button" title={TRUSTED_TITLE} aria-label="Trusted. Click to stop trusting this vault." onClick={onRemoveTrust} className={TAG_BUTTON}>
          <Tag tone="info" icon="shieldCheck">
            <span className={compactWord}>Trusted</span>
          </Tag>
        </button>
      </span>
    );
  }
  if (kind === "untrusted") {
    return (
      <span data-cv-vault-trust="untrusted" className={HEAD_HOVER_ONLY}>
        <IconButton size="sm" icon="shield" title={NOT_TRUSTED_TITLE} label="Agents ask first" onClick={onTrust} />
      </span>
    );
  }
  return <span data-cv-vault-trust="" className="contents" />;
}

function nameTitle(vault: PanelVault): string {
  return [vault.name, vault.path].filter(Boolean).join("\n");
}

/**
 * One vault in the Vaults panel: a tray with its name, and its tree on the sheet while it is open. A team vault's name follows a
 * team glyph; beside the name stand the tags (trust, startup), which sit right to left from the controls so the fixed ones never
 * move when the trust mark changes width. Sentences (sync trouble, soft-lock reason, note) go on a line of
 * their own under both, so controls that appear under the pointer never squeeze them.
 */
export default function VaultSection({ vault, collapsed, onToggle, onLock, onUnlock, autoUnlock = false, startup = false, count, note, trusted = false, teamTrustAllowed = false, onTrust, onRemoveTrust, onSettings, onMenu, sync, children }: VaultSectionProps) {
  const open = vault.state === "open";
  const expandable = open;
  const lockLabel = open ? "Open" : "Locked";
  const kind = trustKind(vault, trusted, teamTrustAllowed, onTrust);
  const team = vault.kind === "team";
  const toggleRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const tagsRef = useRef<HTMLDivElement>(null);
  const compact = useCompactTags({ toggle: toggleRef, title: titleRef, tags: tagsRef }, `${kind}|${startup}`, vault.name);
  // Icons alone only when the name would otherwise lose its room; the word stays for screen readers and the tooltip.
  const compactWord = compact ? "sr-only" : "";
  const trustMark = <TrustMark kind={kind} compactWord={compactWord} onTrust={onTrust} onRemoveTrust={onRemoveTrust} />;
  const stateText = autoUnlock ? `${lockLabel}. ${INDICATOR_TEXT}` : lockLabel;
  const softLockText = vault.state === "unavailable" && vault.lockedReason ? SOFT_LOCK_TEXT[vault.lockedReason] : null;
  const line = open && count ? LINE.count : LINE.nameOnly;
  const hasNotes = Boolean(sync?.attention) || softLockText !== null || Boolean(note);
  return (
    <section
      data-cv-vault-section=""
      data-cv-vault-name={vault.name}
      data-cv-vault-state={vault.state}
      data-vault-id={vault.vaultId ?? undefined}
      data-cv-vault-path={vault.path ?? undefined}
      aria-label={vault.name}
      aria-current={vault.front ? "true" : undefined}
    >
      <Tray>
        <div
          data-cv-vault-head=""
          onContextMenu={
            onMenu
              ? (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onMenu(e.clientX, e.clientY, false);
                }
              : undefined
          }
          className={cx(
            "group grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1 py-1 pr-2 pl-1",
            !open && "text-ink-muted",
          )}
        >
          <div data-cv-vault-fit="" className={cx("flex min-w-0 items-center gap-1", line)}>
            <button
              ref={toggleRef}
              type="button"
              data-cv-vault-toggle=""
              disabled={!expandable}
              aria-expanded={expandable ? !collapsed : undefined}
              onClick={onToggle}
              title={nameTitle(vault)}
              className={cx("flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 text-left enabled:hover:bg-hover disabled:cursor-default", COLOR_TRANSITION)}
            >
              <span className="flex size-4 shrink-0 items-center justify-center text-ink-muted">
                {expandable && (collapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5">
                  {team && (
                    <span data-cv-vault-team="" title={TEAM_TITLE} className="flex shrink-0 items-center text-ink-muted">
                      <UsersIcon size={16} aria-hidden />
                      <span className="sr-only">Team vault</span>
                    </span>
                  )}
                  <span data-cv-vault-lock-state="" data-cv-auto-unlock-indicator={autoUnlock ? "" : undefined} className="sr-only">
                    {stateText}
                  </span>
                  <span
                    ref={titleRef}
                    data-cv-vault-title=""
                    className={cx("min-w-0 truncate text-body font-semibold", open ? (vault.front ? "text-ink" : "text-ink-secondary") : "text-ink-muted")}
                  >
                    {vault.name}
                  </span>
                </span>
                {open && count}
              </span>
            </button>
            <div ref={tagsRef} data-cv-vault-tags="" data-cv-vault-tags-compact={compact ? "" : undefined} className="flex h-5 shrink-0 items-center gap-1">
              {trustMark}
              {startup && (
                <Tag icon="playerPlay" title={STARTUP_TITLE}>
                  <span className={compactWord}>Startup</span>
                </Tag>
              )}
            </div>
          </div>
          {hasNotes && (
            <div data-cv-vault-notes="" className={cx("col-span-2 row-start-2 flex flex-wrap items-center gap-1 pr-1 pb-1.5 empty:hidden", NOTES_INDENT, note ? "mt-0.75" : "-mt-1")}>
              {sync?.attention && <span className="text-meta text-warning">{sync.text}</span>}
              {softLockText && <span className="text-meta text-ink-muted">{softLockText}</span>}
              {note}
            </div>
          )}
          <div data-cv-vault-controls="" className={cx("col-start-2 row-start-1 flex items-center gap-1", line)}>
            {open && onSettings && (
              <span data-cv-vault-settings-slot="" className={HEAD_HOVER_ONLY}>
                <IconButton
                  data-cv-vault-settings=""
                  icon="settings"
                  size="sm"
                  label={`Members and access: ${vault.name}`}
                  title={sync ? `Members and access. ${sync.text}` : "Members and access"}
                  onClick={onSettings}
                />
              </span>
            )}
            {/* Out of the row at rest, like settings, so the name keeps that room; Tab from the name reaches it. */}
            {onMenu && (
              <span data-cv-vault-more-slot="" className={HEAD_HOVER_ONLY}>
                <IconButton
                  data-cv-vault-more=""
                  icon="ellipsis"
                  size="sm"
                  label={`More actions: ${vault.name}`}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    onMenu(rect.right, rect.bottom, true);
                  }}
                />
              </span>
            )}
            {vault.state === "locked" ? (
              <Button size="sm" variant="secondary" data-cv-vault-unlock="" onClick={onUnlock}>
                Unlock
              </Button>
            ) : (
              <IconButton data-cv-vault-lock="" icon="lock" size="sm" label={`Lock ${vault.name}`} title={autoUnlock ? `Lock. ${INDICATOR_TEXT}` : "Lock"} onClick={onLock} />
            )}
          </div>
        </div>
        {open && !collapsed && (
          <TraySheet data-cv-vault-body="">{children}</TraySheet>
        )}
      </Tray>
    </section>
  );
}
