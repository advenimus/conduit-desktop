import { useState, useEffect, useRef, useCallback } from "react";
import type { VaultPlacement } from "./AppShell";
import { ClockIcon } from "../../lib/icons";
import { Badge, Button, Callout, IconButton, SearchInput, cx } from "../ui";
import VaultList from "../vault-panel/VaultList";
import { bringToFront } from "../vault-panel/useVaultSections";
import { TeamInvitationBanner } from "./TeamInvitationBanner";
import OpenSessionsList from "./shell/OpenSessionsList";
import VaultSwitcherMenu from "../vault/VaultSwitcherMenu";
import { useEntryStore } from "../../stores/entryStore";
import type { VaultEntriesShape } from "../../stores/vault-entries";
import { isUnreportedId } from "../../stores/open-vault-list";
import { useShallow } from "zustand/react/shallow";
import { useVaultStore } from "../../stores/vaultStore";
import { useShellStore } from "../../stores/shellStore";
import { useAuthStore } from "../../stores/authStore";
import { useTeamStore } from "../../stores/teamStore";
import { useTierStore } from "../../stores/tierStore";
import { invoke } from "../../lib/electron";
import { openHome } from "../../lib/openHome";
import { openKnowledgeView } from "../../lib/openDashboard";
import CloudSyncIndicator from "../vault/CloudSyncIndicator";
import TeamSyncIndicator from "../vault/TeamSyncIndicator";
import PersonalSyncIndicator from "../sync/PersonalSyncIndicator";
import { showContextMenu } from "../../utils/contextMenu";
import { useFrontVaultName, useOpenVaultCount } from "../vault-panel/useFrontVaultName";
import { withShortcut } from "../../lib/shortcutLabel";
import { blankAreaMenu, headerCreateMenu, parseCreateAction, runCreateAction } from "../entries/createMenu";

const CREATE_DISABLED_REASON = "View-only access";

const TRIAL_TONES = {
  urgent: { box: "bg-danger-bg border-danger-border text-danger", icon: "text-danger" },
  moderate: { box: "bg-warning-bg border-warning-border text-warning", icon: "text-warning" },
  none: { box: "bg-info-bg border-info-border text-ink", icon: "text-info" },
} as const;

/** Totals over every open vault's lists: the shown vault's top-level lists plus every other vault's. */
function countAcrossVaults(s: VaultEntriesShape): { totalItems: number; favoriteCount: number } {
  const all = [s, ...Object.values(s.byVault)];
  return {
    totalItems: all.reduce((n, l) => n + l.entries.length + l.folders.length, 0),
    favoriteCount: all.reduce((n, l) => n + l.entries.filter((e) => e.is_favorite).length, 0),
  };
}

/** The Vaults panel: one section per vault, one search over them all, in the vault pane or a narrow window's rail. */
export default function VaultPanel({ placement }: { placement: VaultPlacement }) {
  const [searchQuery, setSearchQuery] = useState("");
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [showVaultMenu, setShowVaultMenu] = useState(false);
  const vaultMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollTopRef = useRef(0);
  const scrollIdleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const counts = useEntryStore(useShallow(countAcrossVaults));
  const frontVaultName = useFrontVaultName();
  const openVaultCount = useOpenVaultCount();
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const showVaults = useShellStore((s) => s.showVaults);
  const toggleVaults = useShellStore((s) => s.toggleVaults);
  const setMenuOpen = useShellStore((s) => s.setMenuOpen);
  const inPane = placement === "pane";
  const { user, authMode, signOut } = useAuthStore();
  const { teamVaults, myRole } = useTeamStore();
  const canCreateEntries = useTeamStore((s) => s.canCreate);
  const { isTeamMember } = useAuthStore();
  const vaultType = useVaultStore((s) => s.vaultType);
  const { isTrialing, trialDaysRemaining, trialEligible, trialUrgency } = useTierStore();
  const [trialPromoDismissed, setTrialPromoDismissed] = useState(() =>
    localStorage.getItem("conduit:trial-promo-dismissed") === "true"
  );
  const showTrialPromo = trialEligible && !trialPromoDismissed && isUnlocked;

  const dismissTrialPromo = useCallback(() => {
    setTrialPromoDismissed(true);
    localStorage.setItem("conduit:trial-promo-dismissed", "true");
  }, []);
  const [onboardingDismissed, setOnboardingDismissed] = useState(() =>
    localStorage.getItem("conduit:team-onboarding-dismissed") === "true"
  );
  const showTeamOnboarding =
    isTeamMember && myRole === "admin" && teamVaults.length === 0 && isUnlocked && !onboardingDismissed;

  const dismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
    localStorage.setItem("conduit:team-onboarding-dismissed", "true");
  }, []);

  useEffect(() => {
    setMenuOpen(showVaultMenu);
    return () => setMenuOpen(false);
  }, [showVaultMenu, setMenuOpen]);

  // Homepage search delegation: bring the vaults forward and focus the search field
  useEffect(() => {
    const handleFocusSearch = () => {
      showVaults();
      setTimeout(() => searchInputRef.current?.focus(), 200);
    };

    const handleSidebarSearch = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.query) {
        setSearchQuery(detail.query);
      }
      showVaults();
      setTimeout(() => searchInputRef.current?.focus(), 200);
    };

    document.addEventListener("conduit:focus-sidebar-search", handleFocusSearch);
    document.addEventListener("conduit:sidebar-search", handleSidebarSearch);

    return () => {
      document.removeEventListener("conduit:focus-sidebar-search", handleFocusSearch);
      document.removeEventListener("conduit:sidebar-search", handleSidebarSearch);
    };
  }, [showVaults]);

  // Load persisted favorites filter state
  useEffect(() => {
    invoke<boolean | null>("ui_state_get", { key: "favorites-filter" }).then((val) => {
      if (typeof val === "boolean") setShowFavoritesOnly(val);
    }).catch(() => {});
  }, []);

  const handleToggleFavorites = () => {
    const next = !showFavoritesOnly;
    setShowFavoritesOnly(next);
    invoke("ui_state_set", { key: "favorites-filter", value: next }).catch(() => {});
  };

  // Close vault menu on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        vaultMenuRef.current &&
        !vaultMenuRef.current.contains(e.target as Node)
      ) {
        setShowVaultMenu(false);
      }
    };
    if (showVaultMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showVaultMenu]);

  const runSelectedCreate = (selected: string | null) => {
    const action = parseCreateAction(selected);
    if (action) runCreateAction(action, null);
  };

  const handleNewEntryMenu = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    runSelectedCreate(await showContextMenu(rect.right, rect.bottom, headerCreateMenu(), { anchorRight: true }));
  };

  // Rows open their own menu and stop the event, so this only sees blank space: it creates in the vault around it.
  const handleTreeContextMenu = async (e: React.MouseEvent) => {
    e.preventDefault();
    const { clientX, clientY } = e;
    const around = (e.target as Element).closest?.("[data-cv-vault-section][data-cv-vault-state=open]")?.getAttribute("data-vault-id");
    if (around && !isUnreportedId(around)) await bringToFront(around);
    const disabled = useVaultStore.getState().vaultType === "team" && !useTeamStore.getState().canCreate();
    runSelectedCreate(await showContextMenu(clientX, clientY, blankAreaMenu(!disabled)));
  };

  const handleNewFolder = () => {
    document.dispatchEvent(new CustomEvent("conduit:new-folder"));
  };

  const handleSettings = () => {
    document.dispatchEvent(new CustomEvent("conduit:settings"));
  };

  const isCreateDisabled = vaultType === "team" && !canCreateEntries();

  const { totalItems, favoriteCount } = counts;

  // With several vaults open the buttons act on the one in front, so their tips name it.
  const createTarget = openVaultCount > 1 && frontVaultName ? ` in ${frontVaultName}` : "";

  const trialTone = TRIAL_TONES[trialUrgency === "urgent" || trialUrgency === "moderate" ? trialUrgency : "none"];

  const vaultMenu = (
    <div className="relative" ref={vaultMenuRef}>
      <IconButton
        data-cv-vault-switcher=""
        icon="folderOpen"
        label="Open or create a vault"
        aria-haspopup="menu"
        aria-expanded={showVaultMenu}
        onClick={() => setShowVaultMenu(!showVaultMenu)}
      />
      {showVaultMenu && <VaultSwitcherMenu align="right" onClose={() => setShowVaultMenu(false)} />}
    </div>
  );

  return (
    <div data-sidebar-panel="" className="flex min-h-0 flex-1 flex-col">
      <div
        data-cv-sidebar-header
        data-cv-pane-header={inPane ? "" : undefined}
        data-cv-titlebar={inPane ? "" : undefined}
        className={cx("flex shrink-0 items-center gap-0.5 px-1", inPane ? "h-tabstrip" : "h-8")}
      >
        <span className="min-w-0 flex-1 truncate px-1.5 text-body font-semibold text-ink">{inPane && "Vaults"}</span>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            icon={showFavoritesOnly ? "starFilled" : "star"}
            label={showFavoritesOnly ? "Show all entries" : "Show favorites only"}
            onClick={handleToggleFavorites}
            tone={showFavoritesOnly ? "inherit" : "default"}
            className={showFavoritesOnly ? "text-favorite" : undefined}
          />
          <IconButton
            icon="plus"
            label="New Entry"
            title={isCreateDisabled ? CREATE_DISABLED_REASON : withShortcut(`New Entry${createTarget}`, { key: "e" })}
            disabled={isCreateDisabled}
            disabledReason={CREATE_DISABLED_REASON}
            aria-haspopup="menu"
            onClick={handleNewEntryMenu}
          />
          <IconButton
            icon="folderPlus"
            label="New Folder"
            title={isCreateDisabled ? CREATE_DISABLED_REASON : withShortcut(`New Folder${createTarget}`, { key: "n", shift: true })}
            disabled={isCreateDisabled}
            disabledReason={CREATE_DISABLED_REASON}
            onClick={handleNewFolder}
          />
          {vaultMenu}
          {inPane && <IconButton icon="chevronRight" label="Hide vaults" title={withShortcut("Hide vaults", { key: "b" })} onClick={toggleVaults} />}
        </div>
      </div>

      {/* Open sessions sit above every vault, outside any one vault's section. */}
      <div data-cv-open-sessions-slot="" className="contents">
        <OpenSessionsList />
      </div>

      {/* Admin onboarding card */}
      {showTeamOnboarding && (
        <Callout
          tone="info"
          size="sm"
          icon="users"
          title="Create your first team vault"
          className="mx-2 mt-2"
          onDismiss={dismissOnboarding}
          actions={
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                document.dispatchEvent(new CustomEvent("conduit:create-team-vault"));
                dismissOnboarding();
              }}
            >
              Create Team Vault
            </Button>
          }
        >
          Share credentials securely with your team.
        </Callout>
      )}

      {/* Team invitation banner */}
      <TeamInvitationBanner />

      {/* Search */}
      <div data-cv-sidebar-search className="px-3 pb-2">
        <SearchInput
          ref={searchInputRef}
          placeholder="Search all open vaults"
          aria-label="Search all open vaults"
          value={searchQuery}
          onChange={setSearchQuery}
          onKeyDown={(e) => {
            if (e.key === "Escape" && searchQuery) {
              e.stopPropagation();
              setSearchQuery("");
            }
          }}
        />
      </div>

      {/* Entry Tree */}
      <div
        ref={(el) => {
          if (el) el.scrollTop = scrollTopRef.current;
        }}
        onScroll={(e) => {
          scrollTopRef.current = e.currentTarget.scrollTop;
          const el = e.currentTarget;
          // base.css scales the thumb token by --sb-opacity, so 1 shows the token color itself
          el.style.setProperty("--sb-opacity", "1");
          if (scrollIdleTimer.current) clearTimeout(scrollIdleTimer.current);
          scrollIdleTimer.current = setTimeout(() => {
            // Fade scrollbar out over 1000ms, time-based for smooth animation
            const duration = 1000;
            const startOpacity = 1;
            const startTime = performance.now();
            const step = (now: number) => {
              const progress = Math.min((now - startTime) / duration, 1);
              const opacity = startOpacity * (1 - progress);
              el.style.setProperty("--sb-opacity", String(opacity));
              if (progress < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          }, 800);
        }}
        data-cv-sidebar-tree=""
        onContextMenu={handleTreeContextMenu}
        className="flex-1 overflow-y-auto overflow-x-hidden px-1 scrollbar-autohide"
      >
        <VaultList searchQuery={searchQuery} showFavoritesOnly={showFavoritesOnly} />
      </div>

      {/* Trial promotion / status */}
      {showTrialPromo && (
        <Callout
          tone="info"
          size="sm"
          icon="sparkles"
          title="Try Pro free for 30 days"
          className="mx-2 mb-2"
          onDismiss={dismissTrialPromo}
          actions={
            <Button size="sm" variant="primary" onClick={() => invoke("auth_open_pricing")}>
              Start Free Trial →
            </Button>
          }
        />
      )}
      {isTrialing && trialDaysRemaining >= 0 && (
        <div className={cx("mx-2 mb-2 flex h-7 items-center gap-2 rounded-md border px-2 text-label font-semibold", trialTone.box)}>
          <ClockIcon size={16} className={cx("shrink-0", trialTone.icon)} />
          <span className="truncate">
            Pro Trial: {trialDaysRemaining} {trialDaysRemaining === 1 ? 'day' : 'days'} left
          </span>
        </div>
      )}
      {/* Footer — home + settings + account */}
      <div data-cv-sidebar-footer className="shrink-0 border-t border-divider">
        <div className="flex h-8 items-center justify-between gap-1 px-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-meta text-ink-faint tabular-nums whitespace-nowrap">
              {showFavoritesOnly
                ? `${favoriteCount} ${favoriteCount === 1 ? "favorite" : "favorites"}`
                : `${totalItems} ${totalItems === 1 ? "item" : "items"}${openVaultCount > 1 ? ` in ${openVaultCount} vaults` : ""}`}
            </span>
            <PersonalSyncIndicator />
            <CloudSyncIndicator />
            <TeamSyncIndicator />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <IconButton icon="home" label="Home" onClick={openHome} />
            <IconButton icon="notes" label="Knowledge" onClick={openKnowledgeView} />
            <IconButton icon="settings" label="Settings" title={withShortcut("Settings", { key: "," })} onClick={handleSettings} />
          </div>
        </div>
        {user ? (
          <div className="flex h-8 items-center justify-between gap-2 px-2 border-t border-divider">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "account" } }))}
                className="min-w-0 truncate text-left text-label text-ink-muted hover:text-ink hover:underline"
                title="Account Settings"
              >
                {user.email}
              </button>
              {authMode === 'cached' && (
                <Badge tone="warning" className="shrink-0">
                  offline
                </Badge>
              )}
            </div>
            {showSignOutConfirm ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => { setShowSignOutConfirm(false); await signOut(); }}
                >
                  Confirm
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowSignOutConfirm(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <IconButton icon="logout" tone="danger" label="Sign Out" onClick={() => setShowSignOutConfirm(true)} />
            )}
          </div>
        ) : authMode === 'local' ? (
          <div className="px-2 py-1.5 border-t border-divider">
            <Button variant="link" size="sm" icon="login" onClick={() => useAuthStore.getState().exitToSignIn()}>
              Sign in to start a free Pro trial
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
