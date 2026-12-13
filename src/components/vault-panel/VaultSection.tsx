import type { ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon, LockIcon, LockOpenIcon } from "../../lib/icons";
import { Badge, Button, IconButton, IconSlot, cx } from "../ui";
import type { PanelVault } from "./panel-vaults";
import type { VaultLockReason } from "../../stores/open-vault-list";
import { INDICATOR_TEXT } from "../../lib/startup-vault-copy";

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

/** Lines the note row up under the name: padding, chevron, gap, lock icon, gap. */
const NOTES_INDENT = "pl-[50px]";

/** The tree hangs from a guide line under the chevron's middle: padding, button padding, half the 20px chevron box, less half the line. */
const BODY_GUIDE = "ml-[15px] border-l border-control pb-1";

interface Compact {
  /** On each word tag's word: hidden to the eye, kept for screen readers. */
  readonly word: string;
  /** On each word tag's box: the narrower padding of an icon alone. */
  readonly box: string;
}

/**
 * Below these widths of the name-and-tags area the word tags show their icon alone, with the word in
 * the tooltip and for screen readers, so the name keeps room for about ten letters. Keyed by how many
 * word tags show; each width is the name's lead (52px and a gap), 80px of name, and the widest set of
 * tags with words at that count.
 */
const COMPACT: Readonly<Record<number, Compact>> = {
  0: { word: "", box: "" },
  1: { word: "@max-[14.5rem]:sr-only", box: "@max-[14.5rem]:px-0.5!" },
  2: { word: "@max-[18.5rem]:sr-only", box: "@max-[18.5rem]:px-0.5!" },
  3: { word: "@max-[22rem]:sr-only", box: "@max-[22rem]:px-0.5!" },
};

/** Below this header width the members button gives its room to the name; the vault menu still has it. */
const NARROW_HEAD_HIDDEN = "@max-[16rem]/vault-head:hidden";

const TEAM_TITLE = "Team vault: shared with your team.";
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
  compact: Compact;
  onTrust?: () => void;
  onRemoveTrust?: () => void;
}

function TrustMark({ kind, compact, onTrust, onRemoveTrust }: TrustMarkProps) {
  if (kind === "trusted") {
    return (
      <span data-cv-vault-trust="trusted" className="contents">
        <button
          type="button"
          title={TRUSTED_TITLE}
          aria-label="Trusted. Click to stop trusting this vault."
          onClick={onRemoveTrust}
          className={cx("inline-flex h-4 items-center gap-1 rounded border border-link px-1 text-badge font-semibold text-link hover:bg-hover", compact.box)}
        >
          <IconSlot icon="shieldCheck" size={12} compact className="shrink-0" />
          <span className={compact.word}>Trusted</span>
        </button>
      </span>
    );
  }
  if (kind === "untrusted") {
    return (
      <span data-cv-vault-trust="untrusted" className="contents">
        <button
          type="button"
          title={NOT_TRUSTED_TITLE}
          onClick={onTrust}
          className="inline-flex h-4 items-center rounded border border-card-border px-0.5 text-badge font-semibold text-ink-faint hover:bg-hover hover:text-ink-secondary"
        >
          <IconSlot icon="shield" size={12} compact className="shrink-0" />
          <span className="sr-only">Agents ask first</span>
        </button>
      </span>
    );
  }
  return <span data-cv-vault-trust="" className="contents" />;
}

function nameTitle(vault: PanelVault): string {
  return [vault.name, vault.path].filter(Boolean).join("\n");
}

/**
 * One vault in the Vaults panel. The name shares one line with the tags (trust, team, startup), which sit
 * right to left from the controls so the fixed ones never move when the trust mark changes width. Sentences
 * (sync trouble, soft-lock reason, note) go on a line under the name.
 */
export default function VaultSection({ vault, collapsed, onToggle, onLock, onUnlock, autoUnlock = false, startup = false, note, trusted = false, teamTrustAllowed = false, onTrust, onRemoveTrust, onSettings, onMenu, sync, children }: VaultSectionProps) {
  const open = vault.state === "open";
  const expandable = open;
  const lockLabel = open ? "Open" : "Locked";
  const kind = trustKind(vault, trusted, teamTrustAllowed, onTrust);
  const team = vault.kind === "team";
  const compact = COMPACT[Number(kind === "trusted") + Number(team) + Number(startup)];
  const trustMark = <TrustMark kind={kind} compact={compact} onTrust={onTrust} onRemoveTrust={onRemoveTrust} />;
  const softLockText = vault.state === "unavailable" && vault.lockedReason ? SOFT_LOCK_TEXT[vault.lockedReason] : null;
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
      className={cx(vault.kind === "team" && "border-l-2 border-l-team-border-strong")}
    >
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
          "group @container/vault-head flex min-h-7 items-start gap-1 py-1 pr-1 pl-1",
          vault.kind === "team" && open && "bg-team",
          !open && "text-ink-faint",
        )}
      >
        <div data-cv-vault-fit="" className="@container flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-5 min-w-0 items-start gap-1">
            <button
              type="button"
              data-cv-vault-toggle=""
              disabled={!expandable}
              aria-expanded={expandable ? !collapsed : undefined}
              onClick={onToggle}
              title={nameTitle(vault)}
              className="flex min-h-5 min-w-0 flex-1 items-start gap-1 rounded px-0.5 text-left enabled:hover:bg-hover disabled:cursor-default"
            >
              <span className="flex size-5 shrink-0 items-center justify-center text-ink-muted">
                {expandable && (collapsed ? <ChevronRightIcon size={16} /> : <ChevronDownIcon size={16} />)}
              </span>
              <span
                data-cv-vault-lock-state=""
                data-cv-auto-unlock-indicator={autoUnlock ? "" : undefined}
                className="flex size-5 shrink-0 items-center justify-center"
                title={autoUnlock ? `${lockLabel}. ${INDICATOR_TEXT}` : lockLabel}
              >
                {open ? <LockOpenIcon size={12} className="text-ink-muted" /> : <LockIcon size={12} className="text-ink-faint" />}
                <span className="sr-only">{autoUnlock ? `${lockLabel}. ${INDICATOR_TEXT}` : lockLabel}</span>
              </span>
              <span
                data-cv-vault-title=""
                className={cx(
                  "min-w-0 truncate text-body leading-5 font-semibold",
                  open ? (vault.front ? "text-ink" : "text-ink-secondary") : "text-ink-faint",
                )}
              >
                {vault.name}
              </span>
            </button>
            <div data-cv-vault-tags="" className="flex h-5 shrink-0 items-center gap-1">
              {trustMark}
              {team && (
                <Badge tone="neutral" icon="users" className={cx("px-1!", compact.box)} title={TEAM_TITLE}>
                  <span className={compact.word}>Team</span>
                </Badge>
              )}
              {startup && (
                <Badge tone="neutral" icon="rocket" className={cx("px-1!", compact.box)} title={STARTUP_TITLE}>
                  <span className={compact.word}>Startup</span>
                </Badge>
              )}
            </div>
          </div>
          {hasNotes && (
            <div data-cv-vault-notes="" className={cx("flex flex-wrap items-center gap-1 pb-0.5", NOTES_INDENT)}>
              {sync?.attention && <span className="text-meta text-warning">{sync.text}</span>}
              {softLockText && <span className="text-meta text-ink-faint">{softLockText}</span>}
              {note}
            </div>
          )}
        </div>
        <div data-cv-vault-controls="" className="flex min-h-5 shrink-0 items-center gap-1">
          {open && onSettings && (
            <IconButton
              data-cv-vault-settings=""
              icon="settings"
              size="sm"
              className={NARROW_HEAD_HIDDEN}
              label={`Members and access: ${vault.name}`}
              title={sync ? `Members and access. ${sync.text}` : "Members and access"}
              onClick={onSettings}
            />
          )}
          {onMenu && (
            <IconButton
              data-cv-vault-more=""
              icon="ellipsis"
              size="sm"
              label={`More actions: ${vault.name}`}
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onMenu(rect.right, rect.bottom, true);
              }}
            />
          )}
          {vault.state === "locked" ? (
            <Button size="sm" variant="secondary" data-cv-vault-unlock="" onClick={onUnlock}>
              Unlock
            </Button>
          ) : (
            <IconButton data-cv-vault-lock="" icon="lock" size="sm" label={`Lock ${vault.name}`} onClick={onLock} />
          )}
        </div>
      </div>
      {open && !collapsed && <div data-cv-vault-body="" className={BODY_GUIDE}>
          {children}
        </div>}
    </section>
  );
}
