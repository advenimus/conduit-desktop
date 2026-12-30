import { useEffect, useState } from "react";
import { Button, FIELD_LABEL_CLASS, TextInput } from "@conduit/design-system";
import { toast } from "../../common/Toast";
import { invoke } from "../../../lib/electron";
import { generateTotpCode } from "../../../lib/totp";
import Field from "../Field";
import { errorText } from "../../../lib/errorText";
import { clearSecret, hasSecret, typeSecret, undoClear, type SecretDraft } from "../../../lib/savedSecret";
import { useEntryTotp } from "../../../lib/entryTotp";

export interface TotpSectionProps {
  totpSecret?: SecretDraft;
  setTotpSecret?: (v: SecretDraft) => void;
  /** The entry being edited: its saved one-time password's current code is read from the main process. */
  totpEntryId?: string | null;
  totpIssuer?: string;
  setTotpIssuer?: (v: string) => void;
  totpLabel?: string;
  setTotpLabel?: (v: string) => void;
  totpAlgorithm?: string;
  setTotpAlgorithm?: (v: string) => void;
  totpDigits?: number;
  setTotpDigits?: (v: number) => void;
  totpPeriod?: number;
  setTotpPeriod?: (v: number) => void;
}

interface DecodedQr {
  secret: string;
  issuer: string | null;
  label: string | null;
  algorithm: string;
  digits: number;
  period: number;
}

function useTotpPreview(secret: string | undefined, algorithm: string | undefined, digits: number | undefined, period: number | undefined) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!secret) {
      setPreview(null);
      return;
    }
    const update = () => {
      try {
        setPreview(generateTotpCode({ secret, algorithm: algorithm ?? "SHA1", digits: digits ?? 6, period: period ?? 30 }).code);
      } catch {
        // An incomplete or invalid secret while typing has no code to show.
        setPreview(null);
      }
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [secret, algorithm, digits, period]);
  return preview;
}

/** The one-time password (TOTP) group of the Credentials tab. A saved seed is never loaded: its code comes from the main process. */
export default function TotpSection(props: TotpSectionProps) {
  const { totpIssuer, totpLabel, totpAlgorithm, totpDigits, totpPeriod } = props;
  const draft = props.totpSecret;
  const typed = draft?.typed ?? "";
  const keepsSaved = !!draft && draft.saved && !draft.cleared && typed === "";
  const [showManual, setShowManual] = useState(false);
  const typedPreview = useTotpPreview(typed, totpAlgorithm, totpDigits, totpPeriod);
  const savedCode = useEntryTotp(keepsSaved ? props.totpEntryId ?? null : null);
  const preview = keepsSaved ? savedCode?.code ?? null : typedPreview;
  const setTyped = (value: string) => draft && props.setTotpSecret?.(typeSecret(draft, value));

  const handleImportQr = async () => {
    try {
      const filePath = await invoke<string | null>("totp_pick_qr_image");
      if (!filePath) return;
      const result = await invoke<DecodedQr>("totp_decode_qr", { filePath });
      setTyped(result.secret);
      props.setTotpIssuer?.(result.issuer ?? "");
      props.setTotpLabel?.(result.label ?? "");
      props.setTotpAlgorithm?.(result.algorithm);
      props.setTotpDigits?.(result.digits);
      props.setTotpPeriod?.(result.period);
      setShowManual(false);
      toast.success("QR code imported");
    } catch (err) {
      toast.error(errorText(err, "Failed to decode QR code"));
    }
  };

  const handleRemove = () => {
    if (draft) props.setTotpSecret?.(clearSecret(draft));
    props.setTotpIssuer?.("");
    props.setTotpLabel?.("");
    props.setTotpAlgorithm?.("SHA1");
    props.setTotpDigits?.(6);
    props.setTotpPeriod?.(30);
    setShowManual(false);
  };

  return (
    <div role="group" aria-label="One-time password">
      {/* As high as a field's label, so the group starts like the fields around it. */}
      <div className="mb-1 flex h-4 items-center justify-between">
        <span className={FIELD_LABEL_CLASS}>One-time password</span>
        {draft && hasSecret(draft) && (
          <Button variant="ghost-danger" size="sm" onClick={handleRemove} className="-mr-2">
            Remove
          </Button>
        )}
      </div>

      <div className="space-y-2">
        {draft?.cleared && (
          <p data-cv-saved-secret="cleared" className="flex flex-wrap items-center gap-x-1.5 text-meta text-ink-muted">
            The saved one-time password will be removed when you save.
            <Button variant="link" size="sm" onClick={() => props.setTotpSecret?.(undoClear(draft))} className="-my-1">Undo</Button>
          </p>
        )}
        {!draft || !hasSecret(draft) ? (
          <>
            <div className="flex gap-2">
              <Button icon="qrcode" onClick={handleImportQr}>
                Import QR code
              </Button>
              <Button icon="keyboard" onClick={() => setShowManual(!showManual)}>
                Enter setup key
              </Button>
            </div>
            {showManual && (
              <div className="space-y-4 pt-2">
                <Field label="Setup key (from the QR code page)">
                  <TextInput
                    value={typed}
                    onChange={(e) => setTyped(e.target.value.toUpperCase().replace(/\s/g, ""))}
                    mono
                  />
                </Field>
                <div className="flex gap-3">
                  <Field label="Issuer (optional)" className="min-w-0 flex-1">
                    <TextInput value={totpIssuer ?? ""} onChange={(e) => props.setTotpIssuer?.(e.target.value)} />
                  </Field>
                  <Field label="Account (optional)" className="min-w-0 flex-1">
                    <TextInput value={totpLabel ?? ""} onChange={(e) => props.setTotpLabel?.(e.target.value)} />
                  </Field>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="text-meta text-ink-muted">
              {totpIssuer && (
                <div className="text-ink-secondary wrap-anywhere">
                  <span className="text-ink-muted">Issuer:</span> {totpIssuer}
                  {totpLabel && <> &middot; <span className="text-ink-muted">Account:</span> {totpLabel}</>}
                </div>
              )}
              <div className="tabular-nums">
                {totpAlgorithm ?? "SHA1"}, {totpDigits ?? 6} digits, {totpPeriod ?? 30}s
              </div>
            </div>
            {preview && (
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-title tabular-nums text-ink">
                  {preview.slice(0, Math.ceil(preview.length / 2))} {preview.slice(Math.ceil(preview.length / 2))}
                </span>
                <span className="text-meta text-ink-muted">{keepsSaved ? "Current code" : "Preview"}</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
