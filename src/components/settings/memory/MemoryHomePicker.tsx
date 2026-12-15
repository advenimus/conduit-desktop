import { SettingsRow, Select } from "../../ui";
import { ROW_SELECT } from "../settings-styles";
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
      description="Memories about you, not one vault, go in this personal vault, never a team vault."
      toggle={
      <Select
        aria-label="Memory home"
        wrapperClassName={ROW_SELECT}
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
      }
    />
  );
}
