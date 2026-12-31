import { PickerField, type PickerFieldProps } from "@conduit/design-system";
import { useEntryStore } from "../../../stores/entryStore";
import { useVaultStore } from "../../../stores/vaultStore";
import EntryTypeChip from "../EntryTypeChip";
import { titleWhenCut } from "../../../lib/cutTitle";

interface CredentialFieldProps extends Omit<PickerFieldProps, "chip" | "children" | "name"> {
  credentialId: string | null;
  credentialName: string | null;
  /** What an empty field means, or asks for. */
  placeholder: string;
}

/** The field that opens the credential picker, with the chosen credential as the tree draws it. */
export default function CredentialField({ credentialId, credentialName, ...rest }: CredentialFieldProps) {
  const entry = useEntryStore((s) => s.entries.find((e) => e.id === credentialId));
  const credentialType = useVaultStore((s) => s.credentials.find((c) => c.id === credentialId)?.credential_type ?? null);
  return (
    <PickerField
      chip={credentialId ? <EntryTypeChip size="sm" entry={entry ?? { entry_type: "credential", credential_type: credentialType, icon: null, color: null }} /> : undefined}
      {...rest}
    >
      {credentialId ? (
        <span className="block truncate" onPointerEnter={titleWhenCut}>
          {credentialName ?? "Unknown credential"}
        </span>
      ) : null}
    </PickerField>
  );
}
