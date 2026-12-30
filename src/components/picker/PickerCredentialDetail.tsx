import { useState, useCallback } from "react";
import type { CredentialDto } from "../../types/credential";
import { useEntryTotp } from "../../lib/entryTotp";
import { copyInMain, type EntrySecretField } from "../../lib/entryLogin";
import { toast } from "../common/Toast";
import { CountdownRing, EmptyState, Fact, FactList, IconButton } from "@conduit/design-system";
import EntryTypeChip from "../entries/EntryTypeChip";
import { loginChip, tipIfLong, type LoginAppearance } from "./pickerCredential";

interface PickerCredentialDetailProps {
  credential: CredentialDto;
  /** The same login as the list gave it, which has the drawing and color a person set on it. */
  listed?: LoginAppearance;
  /** The vault the picker listed this login from. */
  vaultId: string | null;
  onBack: () => void;
}

interface Row {
  label: string;
  field: string;
  /** Shown and copied here; saved secrets are copied by the main process and never shown. */
  value?: string;
  secret?: EntrySecretField;
  totp?: boolean;
}

const MASK = "•".repeat(12);

function formatTotpCode(code: string): string {
  const mid = Math.ceil(code.length / 2);
  return code.slice(0, mid) + " " + code.slice(mid);
}

export default function PickerCredentialDetail({ credential, listed, vaultId, onBack }: PickerCredentialDetailProps) {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const totp = useEntryTotp(credential.has_totp ? credential.id : null, vaultId);

  const flash = (field: string) => {
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const copyPlain = useCallback(async (text: string, field: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(field);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  }, []);

  const copy = async (row: Row) => {
    if (row.value !== undefined) return copyPlain(row.value, row.field, row.label);
    if (await copyInMain("entry_copy_field", { id: credential.id, field: row.secret }, row.label, vaultId)) flash(row.field);
  };

  const rows: Row[] = [];
  if (credential.username) rows.push({ label: "Username", field: "username", value: credential.username });
  if (credential.has_password) rows.push({ label: "Password", field: "password", secret: "password" });
  if (credential.has_totp && totp) rows.push({ label: "TOTP Code", field: "totp", secret: "totp", totp: true });
  if (credential.domain) rows.push({ label: "Domain", field: "domain", value: credential.domain });
  if (credential.has_private_key) rows.push({ label: "Private key", field: "private_key", secret: "private_key" });

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 py-2.5">
        <IconButton icon="chevronLeft" label="Back" onClick={onBack} className="-ml-2.5" />
        <EntryTypeChip entry={loginChip({ credential_type: credential.credential_type, icon: listed?.icon, color: listed?.color })} />
        <span className="min-w-0 truncate text-body font-semibold text-ink" title={tipIfLong(credential.name)}>{credential.name}</span>
      </div>

      {rows.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 pb-12">
          <EmptyState icon="key" title="No fields to display" description="This login has nothing saved to copy." />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1.5 pr-1 pb-4 pl-3 [scrollbar-gutter:stable]">
          <FactList layout="above">
            {rows.map((f) => (
              <Fact
                key={f.field}
                label={f.label}
                mono
                actions={
                  <IconButton
                    size="sm"
                    icon={copiedField === f.field ? "check" : "copy"}
                    label="Copy"
                    tone={copiedField === f.field ? "success" : "default"}
                    onClick={() => void copy(f)}
                  />
                }
              >
                {f.totp && totp ? (
                  <span className="flex items-center gap-2">
                    {formatTotpCode(totp.code)}
                    <CountdownRing label="Time left for this code" remaining={totp.remainingSeconds} period={totp.period} showSeconds />
                  </span>
                ) : f.secret ? (
                  <span>{MASK}</span>
                ) : (
                  f.value
                )}
              </Fact>
            ))}
          </FactList>
        </div>
      )}
    </div>
  );
}
