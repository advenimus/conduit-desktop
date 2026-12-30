import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { SettingsRow, Spinner, Switch, Callout } from "@conduit/design-system";
import { useMemorySettings, type OverviewVault } from "../../../lib/memorySettings";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore } from "../../../stores/teamStore";
import { panelVaults } from "../../vault-panel/panel-vaults";
import { unlockSection } from "../../vault-panel/useVaultSections";
import { SettingsEmpty, SettingsSheet } from "../SettingsSection";
import MemoryHomePicker from "../memory/MemoryHomePicker";
import MemoryReviewList from "../memory/MemoryReviewList";
import MemoryVaultGroup, { LockedMemoryGroup } from "../memory/MemoryVaultGroup";

const ON_NOTE = "Chats on this computer load your memories, and the agent saves new ones.";
const OFF_NOTE = "Memory is off on this computer: no chat loads or saves memories, and the ones you have are kept.";

/**
 * Settings > Memory: the "Use memory" switch, the memory home, and every memory grouped by vault with
 * edit, move and delete. The main process opens the text; this page never holds a sealed value or a key.
 */
export default function MemoryTab() {
  const memory = useMemorySettings();
  const { openVaults, activeVaultId, recentVaults, hiddenTeamVaults, currentVaultPath } = useVaultStore(
    useShallow((s) => ({ openVaults: s.openVaults, activeVaultId: s.activeVaultId, recentVaults: s.recentVaults, hiddenTeamVaults: s.hiddenTeamVaults, currentVaultPath: s.currentVaultPath })),
  );
  const teamVaults = useTeamStore((s) => s.teamVaults);
  const sections = useMemo(
    () => panelVaults({ openVaults, activeVaultId, recentVaults, hiddenTeamVaults, teamVaults, currentVaultPath }),
    [openVaults, activeVaultId, recentVaults, hiddenTeamVaults, teamVaults, currentVaultPath],
  );
  const { overview, settings } = memory;
  const groupOf = (vaultId: string | null): OverviewVault | undefined => overview?.vaults.find((v) => v.id === vaultId);

  return (
    <div data-cv-memory-tab="" className="space-y-6">
      <SettingsSheet>
        <SettingsRow
          data-cv-memory-switch=""
          title="Use memory"
          description={settings && !settings.useMemory ? OFF_NOTE : ON_NOTE}
          toggle={<Switch checked={settings?.useMemory ?? true} disabled={settings === null} onChange={(on) => void memory.setUseMemory(on)} />}
        />
        {settings && <MemoryHomePicker home={settings.home} onChange={(id) => void memory.setHome(id)} />}
      </SettingsSheet>
      {overview && <MemoryReviewList vaults={overview.vaults} api={memory} />}
      {memory.failed && overview === null && <Callout tone="danger">Memories could not be read. Close Settings and open it again.</Callout>}
      {!memory.failed && overview === null && (
        <div className="flex justify-center py-4">
          <Spinner />
        </div>
      )}
      {overview && (
        <div className="space-y-6">
          {sections.length === 0 && (
            <SettingsSheet>
              <SettingsEmpty title="Open a vault to see its memories." />
            </SettingsSheet>
          )}
          {sections.map((section) => {
            const group = section.state === "open" ? groupOf(section.vaultId) : undefined;
            if (group && !group.locked) return <MemoryVaultGroup key={section.key} vault={group} api={memory} moveTargets={overview.moveTargets} />;
            return (
              <LockedMemoryGroup
                key={section.key}
                name={section.name}
                team={section.kind === "team"}
                unlockable={section.state === "locked"}
                onUnlock={() => void unlockSection(section)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
