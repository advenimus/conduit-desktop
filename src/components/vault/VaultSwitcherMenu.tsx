import { personalInFront, useVaultStore } from "../../stores/vaultStore";
import { useTeamStore, type TeamVaultSummary } from "../../stores/teamStore";
import { useAuthStore } from "../../stores/authStore";
import { useEntryStore } from "../../stores/entryStore";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import {
  CheckIcon, FolderOpenIcon, LockIcon, LockOpenIcon, NetworkIcon, PlusIcon, type IconComponent
} from "@conduit/design-system/icons";
import { autoUnlockOnFor, useStartupVaultStore } from "../../stores/startupVaultStore";
import { INDICATOR_TEXT } from "../../lib/startup-vault-copy";
import { vaultFileName } from "../vault-panel/panel-vaults";
import { setAddressOnRight, useAddressOnRight } from "../vault-panel/panelSettings";
import TeamVaultsFailed, { useTeamVaultsFailed } from "./TeamVaultsFailed";
import { openRecentVaultMenu, openTeamVaultMenu } from "./recentVaultMenu";
import { openVaultFile } from "./open-vault-file";
import { openTeamVault } from "./open-team-vault";
import { confirmVaultLock } from "../../stores/lockWarningStore";
import { Menu, MenuHeader, MenuItem, MenuSeparator, Popover, type MenuItemProps } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";
import SeePlansLink from "../upgrade/SeePlansLink";

/** Holds the leading slot open on a row with no drawing, so the names line up. */
const NoMark: IconComponent = () => <span className="size-4 shrink-0" />;
const CurrentMark: IconComponent = ({ size }) => <CheckIcon size={size} className="shrink-0 text-ink" />;

interface VaultMenuRowProps extends Omit<MenuItemProps, "onSelect" | "onClick" | "icon"> {
  /** The current vault's check, or the row's drawing. */
  icon?: IconComponent;
  onClick: () => void;
}

/** A row that leaves closing to its own click: some of them keep the menu open. */
function VaultMenuRow({ icon = NoMark, onClick, children, ...rest }: VaultMenuRowProps) {
  return (
    <MenuItem keepOpen icon={icon} onSelect={onClick} {...rest}>
      {children}
    </MenuItem>
  );
}

function RowName({ children }: { children: ReactNode }) {
  return (
    <span className="min-w-0 truncate" onPointerEnter={titleWhenCut}>
      {children}
    </span>
  );
}

interface VaultSwitcherMenuProps {
  /** The button that opens the menu; the menu lines up with its right edge and focus returns to it. */
  anchorRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
}

/** Opens in a popover: Escape and a press outside close it, and the arrow keys work from the first one. */
export default function VaultSwitcherMenu({ anchorRef, open, onClose }: VaultSwitcherMenuProps) {
  return (
    <Popover anchorRef={anchorRef} open={open} onClose={onClose} placement="bottom-end" padding={false} className="w-80 overflow-hidden">
      <VaultSwitcherItems onClose={onClose} />
    </Popover>
  );
}

function memberCountText(count: number): string {
  return `${count} ${count === 1 ? "member" : "members"}`;
}

function VaultSwitcherItems({ onClose }: { onClose: () => void }) {
  const { isUnlocked, currentVaultPath, recentVaults, vaultType, teamVaultId, isNetworkVault, openVaults, activeVaultId } =
    useVaultStore();
  const { teamVaults, myRole, team } = useTeamStore();
  const teamVaultsFailed = useTeamVaultsFailed();
  const { isTeamMember, authMode } = useAuthStore();
  const personalId = useVaultStore(personalInFront);
  const autoUnlockOn = useStartupVaultStore((s) => autoUnlockOnFor(s.status, personalId));

  const openPaths = openVaults.flatMap((v) => (v.kind === "personal" && v.path ? [v.path] : []));
  const openTeamIds = new Set(openVaults.filter((v) => v.kind === "team").map((v) => v.id));
  const otherVaults = [...new Set([...openPaths, ...recentVaults])]
    .filter((p) => p !== currentVaultPath)
    .slice(0, 5);
  const openMark = <span>Open</span>;

  // Opening or choosing a vault never locks or closes another one.
  const handlePersonalVault = async (vaultPath: string) => {
    onClose();
    await openVaultFile(vaultPath);
  };

  const handleTeamVault = async (vault: TeamVaultSummary) => {
    onClose();
    await openTeamVault(vault);
  };

  const handleNewVault = () => {
    onClose();
    document.dispatchEvent(new CustomEvent("conduit:new-vault"));
  };

  const handleOpenVault = () => {
    onClose();
    document.dispatchEvent(new CustomEvent("conduit:open-vault"));
  };

  const handleCreateTeamVault = () => {
    onClose();
    document.dispatchEvent(new CustomEvent("conduit:create-team-vault"));
  };

  const front = openVaults.find((v) => v.id === activeVaultId);
  const frontPath = front?.path ?? currentVaultPath;
  const frontName = front?.displayName || front?.name || (frontPath ? vaultFileName(frontPath) : "this vault");

  /** Locks the vault in front only; other open vaults stay open. */
  const handleLock = async () => {
    onClose();
    if (activeVaultId === null) return;
    if (!(await confirmVaultLock(activeVaultId, frontName))) return;
    await useVaultStore.getState().lockOneVault(activeVaultId);
    useEntryStore.setState({ entries: [], folders: [] });
  };

  // The menu's own rule is to start on a checked row, for a menu that picks one of several. Here it starts at the top.
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(), []);
  const addressOnRight = useAddressOnRight();

  const isPersonalActive = vaultType === "personal";
  const isSignedIn = authMode === "authenticated" || authMode === "cached";

  return (
    <Menu ref={menuRef} autoFocus={false} data-context-menu onClose={onClose} className="max-h-dialog-tabbed overflow-y-auto">
      <MenuHeader>Personal vaults</MenuHeader>

      {/* Current vault */}
      {currentVaultPath && (
        <VaultMenuRow
          icon={isPersonalActive ? CurrentMark : NoMark}
          onContextMenu={(e) => void openRecentVaultMenu(e, currentVaultPath)}
          onClick={() => {
            if (vaultType === "team") {
              handlePersonalVault(currentVaultPath);
            } else {
              onClose();
            }
          }}
          end={
            <span className="flex items-center gap-2">
              {openPaths.includes(currentVaultPath) && openMark}
              {autoUnlockOn && isPersonalActive && (
                <span title={INDICATOR_TEXT} className="inline-flex">
                  <LockOpenIcon size={16} className="shrink-0 text-ink-muted" />
                  <span className="sr-only">{INDICATOR_TEXT}</span>
                </span>
              )}
            </span>
          }
        >
          <span className="flex items-center gap-2">
            <RowName>{currentVaultPath.split(/[/\\]/).pop()?.replace(".conduit", "") ?? "Vault"}</RowName>
            {isNetworkVault && isPersonalActive && (
              <span title="Network vault" className="inline-flex shrink-0">
                <NetworkIcon size={16} className="text-ink-muted" />
              </span>
            )}
          </span>
        </VaultMenuRow>
      )}

      {/* Recent vaults */}
      {otherVaults.map((vaultPath) => {
        const fileName =
          vaultPath.split(/[/\\]/).pop()?.replace(".conduit", "") ?? vaultPath;
        return (
          <VaultMenuRow
            key={vaultPath}
            onClick={() => handlePersonalVault(vaultPath)}
            onContextMenu={(e) => void openRecentVaultMenu(e, vaultPath)}
            title={vaultPath}
            end={openPaths.includes(vaultPath) && openMark}
          >
            {fileName}
          </VaultMenuRow>
        );
      })}

      {/* New / Open vault */}
      <VaultMenuRow icon={PlusIcon} onClick={handleNewVault}>
        New vault...
      </VaultMenuRow>
      <VaultMenuRow icon={FolderOpenIcon} onClick={handleOpenVault}>
        Open vault file...
      </VaultMenuRow>

      {/* Team Vaults section */}
      {isSignedIn && (
        <>
          <MenuSeparator />
          <MenuHeader>Team vaults</MenuHeader>

          {teamVaults.map((vault) => {
            const isActive =
              vaultType === "team" && teamVaultId === vault.id;
            return (
              <VaultMenuRow
                key={vault.id}
                icon={isActive ? CurrentMark : NoMark}
                onContextMenu={(e) => void openTeamVaultMenu(e, vault)}
                onClick={() => {
                  if (isActive) {
                    onClose();
                  } else {
                    handleTeamVault(vault);
                  }
                }}
                title={vault.description ?? vault.name}
                end={
                  <span className="flex items-center gap-2">
                    {openTeamIds.has(vault.id) && openMark}
                    <span>{memberCountText(vault.member_count)}</span>
                  </span>
                }
              >
                {vault.name}
              </VaultMenuRow>
            );
          })}

          <TeamVaultsFailed className="mx-3 my-1" />

          {isTeamMember && team ? (
            <>
              {teamVaults.length === 0 && !teamVaultsFailed && (
                <p className="flex min-h-row items-center px-3 text-meta text-ink-muted">
                  {myRole === "admin" ? "No team vaults yet" : "A team admin can create team vaults."}
                </p>
              )}

              {myRole === "admin" && (
                <VaultMenuRow icon={PlusIcon} onClick={handleCreateTeamVault}>
                  Create team vault...
                </VaultMenuRow>
              )}
            </>
          ) : (
            <div data-cv-team-vaults-plan="" className="flex min-h-row items-center gap-1 px-3 text-meta text-ink-muted">
              Shared team vaults are part of Team. <SeePlansLink />
            </div>
          )}
        </>
      )}

      {/* The menu stays open, so the check and the panel behind it show what the choice does. */}
      <MenuSeparator />
      <VaultMenuRow role="menuitemcheckbox" aria-checked={addressOnRight} icon={addressOnRight ? CurrentMark : NoMark} onClick={() => setAddressOnRight(!addressOnRight)}>
        Address on the right
      </VaultMenuRow>

      {/* Lock & Switch */}
      {isUnlocked && (
        <>
          <MenuSeparator />
          <VaultMenuRow icon={LockIcon} onClick={handleLock} title={`Lock ${frontName}`}>
            Lock {frontName}
          </VaultMenuRow>
        </>
      )}
    </Menu>
  );
}
