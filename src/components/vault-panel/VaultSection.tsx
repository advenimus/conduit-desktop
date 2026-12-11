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
  /** Something shown beside the name, such as "Changes not yet synced". */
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
  /** A team vault's sync state in words. A state that needs attention shows beside the vault's controls. */
  sync?: { text: string; attention: boolean };
  /** The vault's tree; only drawn while it is open and expanded. */
  children?: ReactNode;
}

const TRUSTED_TITLE = "Trusted: agents may use this vault without asking you to unlock it. Click to stop trusting it.";
const NOT_TRUSTED_TITLE = "Agents must ask you to unlock this vault, which is the safe default. Click to let agents use it without asking.";

interface TrustMarkProps {
  vault: PanelVault;
  trusted: boolean;
  teamTrustAllowed: boolean;
  onTrust?: () => void;
  onRemoveTrust?: () => void;
}

/** Trusted shows on every trusted vault; "Agents ask first" only where trust can be granted now (an open personal vault, or a team vault its admin allows). */
function TrustMark({ vault, trusted, teamTrustAllowed, onTrust, onRemoveTrust }: TrustMarkProps) {
  if (trusted) {
    return (
      <span data-cv-vault-trust="trusted" className="contents">
        <button
          type="button"
          title={TRUSTED_TITLE}
          aria-label="Trusted. Click to stop trusting this vault."
          onClick={onRemoveTrust}
          className="inline-flex h-4 items-center gap-1 rounded border border-link px-1 text-badge font-semibold text-link hover:bg-hover"
        >
          <IconSlot icon="shieldCheck" size={12} compact className="shrink-0" />
          Trusted
        </button>
      </span>
    );
  }
  const grantable = vault.kind === "personal" || teamTrustAllowed;
  if (!grantable || vault.state !== "open" || !onTrust) return <span data-cv-vault-trust="" className="contents" />;
  return (
    <span data-cv-vault-trust="untrusted" className="contents">
      <button type="button" title={NOT_TRUSTED_TITLE} onClick={onTrust} className="inline-flex h-4 items-center rounded border border-card-border px-1 text-badge text-ink-secondary hover:bg-hover">
        Agents ask first
      </button>
    </span>
  );
}

function nameTitle(vault: PanelVault): string {
  return [vault.name, vault.path].filter(Boolean).join("\n");
}

/** One vault in the Vaults panel: its name, lock state, trust slot and, while open, its tree. */
export default function VaultSection({ vault, collapsed, onToggle, onLock, onUnlock, autoUnlock = false, startup = false, note, trusted = false, teamTrustAllowed = false, onTrust, onRemoveTrust, onSettings, onMenu, sync, children }: VaultSectionProps) {
  const open = vault.state === "open";
  const expandable = open;
  const lockLabel = open ? "Open" : "Locked";
  return (
    <section
      data-cv-vault-section=""
      data-cv-vault-name={vault.name}
      data-cv-vault-state={vault.state}
      data-vault-id={vault.vaultId ?? undefined}
      data-cv-vault-path={vault.path ?? undefined}
      aria-label={vault.name}
      aria-current={vault.front ? "true" : undefined}
      className={cx("border-b border-divider last:border-b-0", vault.kind === "team" && "border-l-2 border-l-team-border-strong")}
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
          "group flex min-h-7 items-start gap-1 py-1 pr-1 pl-1",
          vault.kind === "team" && open && "bg-team",
          !open && "text-ink-faint",
        )}
      >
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
          <span className="flex min-w-0 flex-col">
            <span
              data-cv-vault-title=""
              className={cx(
                "min-w-0 line-clamp-2 wrap-anywhere text-body leading-5 font-semibold",
                open ? (vault.front ? "text-ink" : "text-ink-secondary") : "text-ink-faint",
              )}
            >
              {vault.name}
            </span>
            {(startup || note) && (
              <span data-cv-vault-tags="" className="flex flex-wrap items-center gap-1 pb-0.5">
                {startup && (
                  <Badge tone="neutral" title="Opens when Conduit starts. Change it from this vault's menu.">
                    Startup
                  </Badge>
                )}
                {note}
              </span>
            )}
          </span>
        </button>
        <div className="flex min-h-5 shrink-0 items-center gap-1">
          {vault.kind === "team" && <Badge tone="neutral">Team</Badge>}
          <TrustMark vault={vault} trusted={trusted} teamTrustAllowed={teamTrustAllowed} onTrust={onTrust} onRemoveTrust={onRemoveTrust} />
          {sync?.attention && <span className="text-meta text-warning">{sync.text}</span>}
          {open && onSettings && (
            <IconButton
              data-cv-vault-settings=""
              icon="settings"
              size="sm"
              label={`Members and access: ${vault.name}`}
              title={sync ? `Members and access. ${sync.text}` : "Members and access"}
              onClick={onSettings}
            />
          )}
          {vault.state === "unavailable" && vault.lockedReason && (
            <span className="text-meta text-ink-faint">{SOFT_LOCK_TEXT[vault.lockedReason]}</span>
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
      {open && !collapsed && <div data-cv-vault-body="">{children}</div>}
    </section>
  );
}
