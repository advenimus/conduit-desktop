import { useState, useEffect, useRef, useCallback } from "react";
import type { VaultPlacement } from "./AppShell";
import { Button, IconButton, InlineNote, ScrollArea, SearchInput, cx, type StatusTone } from "@conduit/design-system";
import VaultList from "../vault-panel/VaultList";
import { bringToFront } from "../vault-panel/useVaultSections";
import { TeamInvitationBanner } from "./TeamInvitationBanner";
import VaultSwitcherMenu from "../vault/VaultSwitcherMenu";
import { useEntryStore } from "../../stores/entryStore";
import type { VaultEntriesShape } from "../../stores/vault-entries";
import { isUnreportedId } from "../../stores/open-vault-list";
import { useShallow } from "zustand/react/shallow";
import { useFadingScrollbar } from "../../hooks/useFadingScrollbar";
import PaneHeader from "./shell/PaneHeader";
import { useVaultStore } from "../../stores/vaultStore";
import { useShellStore } from "../../stores/shellStore";
import { useAuthStore } from "../../stores/authStore";
import { useTeamStore } from "../../stores/teamStore";
import { useTierStore } from "../../stores/tierStore";
import { invoke } from "../../lib/electron";
import CloudSyncIndicator from "../vault/CloudSyncIndicator";
import TeamSyncIndicator from "../vault/TeamSyncIndicator";
import PersonalSyncIndicator from "../sync/PersonalSyncIndicator";
import { showContextMenu } from "../../utils/contextMenu";
import { useFrontVaultName, useOpenVaultCount } from "../vault-panel/useFrontVaultName";
import { withShortcut } from "../../lib/shortcutLabel";
import { openKnowledgeView } from "../../lib/openDashboard";
import { blankAreaMenu, headerCreateMenu, parseCreateAction, runCreateAction } from "../entries/createMenu";

const CREATE_DISABLED_REASON = "View-only access";

const TRIAL_TONES = { urgent: "danger", moderate: "warning", none: "neutral" } as const satisfies Record<string, StatusTone>;

/** Entry totals over every open vault: the shown vault's lists plus every other vault's. Folders are not counted. */
function countAcrossVaults(s: VaultEntriesShape): { entryCount: number; favoriteCount: number } {
  const all = [s, ...Object.values(s.byVault)];
  return {
    entryCount: all.reduce((n, l) => n + l.entries.length, 0),
    favoriteCount: all.reduce((n, l) => n + l.entries.filter((e) => e.is_favorite).length, 0),
  };
}

/** The Vaults panel: one section per vault, one search over them all, in the vault pane or a narrow window's rail. */
export default function VaultPanel({ placement }: { placement: VaultPlacement }) {
  const [searchQuery, setSearchQuery] = useState("");
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [showVaultMenu, setShowVaultMenu] = useState(false);
  const vaultMenuButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollTopRef = useRef(0);
  const fadeScrollbar = useFadingScrollbar();
  const counts = useEntryStore(useShallow(countAcrossVaults));
  const frontVaultName = useFrontVaultName();
  const openVaultCount = useOpenVaultCount();
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const showVaults = useShellStore((s) => s.showVaults);
  const toggleVaults = useShellStore((s) => s.toggleVaults);
  const setMenuOpen = useShellStore((s) => s.setMenuOpen);
  const inPane = placement === "pane";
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
    invoke("ui_state_set", { key: "favorites-filter", value: next }).catch((err) => console.warn("[vaults] could not keep the favorites filter", err));
  };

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

  const isCreateDisabled = vaultType === "team" && !canCreateEntries();

  const { entryCount, favoriteCount } = counts;

  // With several vaults open the buttons act on the one in front, so their tips name it.
  const createTarget = openVaultCount > 1 && frontVaultName ? ` in ${frontVaultName}` : "";

  const showTrialStatus = isTrialing && trialDaysRemaining >= 0;
  const trialTone = TRIAL_TONES[trialUrgency === "urgent" || trialUrgency === "moderate" ? trialUrgency : "none"];

  const vaultMenu = (
    <>
      <IconButton
        ref={vaultMenuButtonRef}
        data-cv-vault-switcher=""
        icon="folderOpen"
        label="Open or create a vault"
        aria-haspopup="menu"
        aria-expanded={showVaultMenu}
        onClick={() => setShowVaultMenu(!showVaultMenu)}
      />
      <VaultSwitcherMenu anchorRef={vaultMenuButtonRef} open={showVaultMenu} onClose={() => setShowVaultMenu(false)} />
    </>
  );

  const controls = (
    <div className="flex shrink-0 items-center gap-1">
      <IconButton
        icon={showFavoritesOnly ? "starFilled" : "star"}
        label={showFavoritesOnly ? "Show all entries" : "Show favorites only"}
        onClick={handleToggleFavorites}
        tone={showFavoritesOnly ? "favorite" : "default"}
      />
      <IconButton
        icon="plus"
        label="New entry"
        title={isCreateDisabled ? CREATE_DISABLED_REASON : withShortcut(`New entry${createTarget}`, { key: "e" })}
        disabled={isCreateDisabled}
        disabledReason={CREATE_DISABLED_REASON}
        aria-haspopup="menu"
        onClick={handleNewEntryMenu}
      />
      <IconButton
        icon="folderPlus"
        label="New folder"
        title={isCreateDisabled ? CREATE_DISABLED_REASON : withShortcut(`New folder${createTarget}`, { key: "n", shift: true })}
        disabled={isCreateDisabled}
        disabledReason={CREATE_DISABLED_REASON}
        onClick={handleNewFolder}
      />
      {vaultMenu}
      {inPane && <IconButton icon="chevronRight" label="Hide vaults" title={withShortcut("Hide vaults", { key: "b" })} onClick={toggleVaults} />}
    </div>
  );

  const search = (
    <SearchInput
      ref={searchInputRef}
      placeholder={inPane ? "Search all open vaults" : "Search vaults"}
      aria-label="Search all open vaults"
      value={searchQuery}
      onChange={setSearchQuery}
      wrapperClassName={inPane ? undefined : "min-w-0 flex-1"}
      onKeyDown={(e) => {
        if (e.key === "Escape" && searchQuery) {
          e.stopPropagation();
          setSearchQuery("");
        }
      }}
    />
  );

  return (
    <div data-sidebar-panel="" className="flex min-h-0 flex-1 flex-col">
      {/* In the rail the switch above names the panel, so the controls share the search row instead of a row of their own. */}
      {inPane && (
        <PaneHeader data-cv-sidebar-header="" className="mb-2">
          <span className="min-w-0 flex-1 truncate px-2 text-body font-semibold text-ink">Vaults</span>
          {controls}
        </PaneHeader>
      )}

      {/* Team invitation banner */}
      <TeamInvitationBanner className={inPane ? "-mt-2 mb-2" : "mb-2 border-t border-waiting-line"} />

      <div data-cv-sidebar-search className={cx("px-3 pb-2 outline-none", !inPane && "flex items-center gap-1")}>
        {search}
        {!inPane && controls}
      </div>

      {/* Entry Tree */}
      <ScrollArea
        ref={(el) => {
          if (el) el.scrollTop = scrollTopRef.current;
        }}
        onScroll={(e) => {
          scrollTopRef.current = e.currentTarget.scrollTop;
          fadeScrollbar(e);
        }}
        data-cv-sidebar-tree=""
        lineProps={{ "data-cv-sidebar-scroll-line": "" }}
        onContextMenu={handleTreeContextMenu}
        className="scrollbar-autohide"
      >
        {/* The fade above sets --sb-opacity 60 times a second. Set again here, it stops: every row would take the new value and be styled again. */}
        <div className="[--sb-opacity:0]">
          <VaultList searchQuery={searchQuery} showFavoritesOnly={showFavoritesOnly} />
        </div>
      </ScrollArea>

      {/* Offers and the trial status: quiet lines at the foot of the tree, never a card. */}
      {(showTeamOnboarding || showTrialPromo || showTrialStatus) && (
        <div data-cv-sidebar-notes="" className="shrink-0 px-3 pb-2">
          {showTeamOnboarding && (
            <InlineNote size="sm" icon="users" action={<IconButton size="sm" icon="close" label="Dismiss" onClick={dismissOnboarding} />}>
              {/* The pane is too narrow for a sentence beside the button, so the button says it and its tip says why. */}
              <Button
                size="sm"
                variant="ghost"
                title="Share credentials with your team"
                className="-ml-1"
                onClick={() => {
                  document.dispatchEvent(new CustomEvent("conduit:create-team-vault"));
                  dismissOnboarding();
                }}
              >
                Create team vault
              </Button>
            </InlineNote>
          )}
          {showTrialPromo && (
            <InlineNote
              size="sm"
              action={
                <>
                  <Button size="sm" variant="ghost" onClick={() => invoke("auth_open_pricing")}>
                    Start free trial
                  </Button>
                  <IconButton size="sm" icon="close" label="Dismiss" onClick={dismissTrialPromo} />
                </>
              }
            >
              Pro is free for 30 days
            </InlineNote>
          )}
          {showTrialStatus && (
            <InlineNote size="sm" icon="clock" tone={trialTone}>
              <span className="block truncate">
                Pro trial: {trialDaysRemaining} {trialDaysRemaining === 1 ? "day" : "days"} left
              </span>
            </InlineNote>
          )}
        </div>
      )}
      {/* Footer: what describes the vaults, and Knowledge. Settings and the account sit under the chats. */}
      <div data-cv-sidebar-footer className="flex h-8 shrink-0 items-center gap-1.5 border-t border-hairline px-3">
        {openVaultCount > 0 && (
          <span data-cv-vaults-count="" className="text-meta text-ink-muted tabular-nums whitespace-nowrap">
            {showFavoritesOnly
              ? `${favoriteCount} ${favoriteCount === 1 ? "favorite" : "favorites"}`
              : `${entryCount} ${entryCount === 1 ? "entry" : "entries"}${openVaultCount > 1 ? ` in ${openVaultCount} vaults` : ""}`}
          </span>
        )}
        {/* First in the row, its drawing and not its box stands under the title. */}
        <IconButton icon="notes" label="Knowledge" onClick={openKnowledgeView} className={openVaultCount > 0 ? undefined : "-ml-1.5"} />
        <PersonalSyncIndicator />
        <CloudSyncIndicator />
        <TeamSyncIndicator />
      </div>
    </div>
  );
}
