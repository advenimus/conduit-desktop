import { useState, useCallback } from "react";
import type { CredentialDto } from "../../types/credential";
import { useEntryTotp } from "../../lib/entryTotp";
import { copyInMain, type EntrySecretField } from "../../lib/entryLogin";
import { toast } from "../common/Toast";
import { IconButton } from "../ui";
import TotpCountdown from "./TotpCountdown";

interface PickerCredentialDetailProps {
  credential: CredentialDto;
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

export default function PickerCredentialDetail({ credential, vaultId, onBack }: PickerCredentialDetailProps) {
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
      {/* Back header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-divider px-3 py-2">
        <IconButton icon="chevronLeft" label="Back" onClick={onBack} />
        <span className="truncate text-body font-semibold text-ink">{credential.name}</span>
      </div>

      {/* Fields */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {rows.map((f) => (
          <div key={f.field}>
            <div className="mb-1 text-meta font-semibold text-ink-secondary">{f.label}</div>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                {f.totp && totp ? (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-title tabular-nums text-ink">{formatTotpCode(totp.code)}</span>
                    <TotpCountdown remaining={totp.remainingSeconds} period={totp.period} />
                  </div>
                ) : f.secret ? (
                  <span className="font-mono text-body text-ink">{MASK}</span>
                ) : (
                  <span className="break-all font-mono text-body text-ink">{f.value}</span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconButton
                  icon={copiedField === f.field ? "check" : "copy"}
                  label="Copy"
                  tone={copiedField === f.field ? "inherit" : "default"}
                  className={copiedField === f.field ? "text-success" : undefined}
                  onClick={() => void copy(f)}
                />
              </div>
            </div>
          </div>
        ))}

        {rows.length === 0 && (
          <div className="flex h-32 items-center justify-center text-body text-ink-muted">
            No fields to display
          </div>
        )}
      </div>
    </div>
  );
}
