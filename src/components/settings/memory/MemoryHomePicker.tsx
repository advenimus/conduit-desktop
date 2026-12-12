import { SettingsRow, Select } from "../../ui";
import type { MemoryHomeView } from "../../../lib/memorySettings";

const DEFAULT_VALUE = "";

/** Where memories about you are kept: a personal vault, never a team vault. */
export default function MemoryHomePicker({ home, onChange }: { home: MemoryHomeView; onChange: (vaultId: string | null) => void }) {
  const current = home.current;
  const listed = current !== null && home.choices.some((c) => c.id === current.id);
  const value = home.chosen && current?.id ? current.id : DEFAULT_VALUE;
  const noVault = home.choices.length === 0 && current === null;
  return (
    <SettingsRow
      data-cv-memory-home=""
      title="Memory home"
      description="Memories about you, not about one vault, are kept in this personal vault. Team vaults can't be picked, so they are never shared with a team."
    >
      <Select
        aria-label="Memory home"
        value={value}
        disabled={noVault}
        onChange={(e) => onChange(e.target.value === DEFAULT_VALUE ? null : e.target.value)}
      >
        <option value={DEFAULT_VALUE}>{current && !home.chosen ? `Automatic (${current.name})` : "Automatic"}</option>
        {home.choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        {home.chosen && current && !listed && current.id && <option value={current.id}>{current.name} (locked)</option>}
      </Select>
    </SettingsRow>
  );
}
