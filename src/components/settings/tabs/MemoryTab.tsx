import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { SectionHeader, SettingsRow, Spinner, Switch, Callout } from "../../ui";
import { useMemorySettings, type OverviewVault } from "../../../lib/memorySettings";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore } from "../../../stores/teamStore";
import { panelVaults } from "../../vault-panel/panel-vaults";
import { unlockSection } from "../../vault-panel/useVaultSections";
import { HINT } from "../settings-styles";
import MemoryHomePicker from "../memory/MemoryHomePicker";
import MemoryReviewList from "../memory/MemoryReviewList";
import MemoryVaultGroup, { LockedMemoryGroup } from "../memory/MemoryVaultGroup";

const OFF_NOTE = "Memory is off on this computer. No chat loads or saves memories. The ones you have are kept.";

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
    <div data-cv-memory-tab="">
      <SectionHeader title="Memory" />
      <SettingsRow
        data-cv-memory-switch=""
        title="Use memory"
        description="Chats on this computer load your memories and the agent saves new ones. Turn it off and no chat loads or saves memories. The ones you have are kept."
        toggle={<Switch checked={settings?.useMemory ?? true} disabled={settings === null} onChange={(on) => void memory.setUseMemory(on)} />}
      />
      {settings && <MemoryHomePicker home={settings.home} onChange={(id) => void memory.setHome(id)} />}
      {settings && !settings.useMemory && (
        <Callout tone="info" className="mt-3">
          {OFF_NOTE}
        </Callout>
      )}
      {overview && <MemoryReviewList vaults={overview.vaults} api={memory} />}
      <SectionHeader title="Memories" className="mt-6" />
      {memory.failed && overview === null && <Callout tone="danger">Memories could not be read. Close Settings and open it again.</Callout>}
      {!memory.failed && overview === null && <Spinner />}
      {overview && (
        <div className="divide-y divide-divider">
          {sections.length === 0 && <p className={`${HINT} py-3`}>Open a vault to see its memories.</p>}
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
