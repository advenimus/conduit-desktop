import { FormField, Select } from "@conduit/design-system";
import type { ImportTarget } from "./importTarget";

/** Asks which open vault to import into; shows nothing when only one vault is open. */
export default function ImportTargetField({ target, disabled }: { target: ImportTarget; disabled?: boolean }) {
  if (!target.asks) return null;
  return (
    <FormField label="Import into" description="More than one vault is open.">
      <Select value={target.vaultId ?? ""} disabled={disabled} onChange={(e) => target.choose(e.target.value || null)}>
        <option value="">Choose a vault</option>
        {target.choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}
