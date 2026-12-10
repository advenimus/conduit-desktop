import { useId, useState } from "react";
import type { EntryType } from "../../../types/entry";
import type { CredentialType } from "../../../types/credential";
import Field from "../Field";
import PasswordGenerateButton from "../../tools/PasswordGenerateButton";
import SshKeyGenerateButton from "../../tools/SshKeyGenerateButton";
import { toast } from "../../common/Toast";
import PasswordHistoryDialog from "../../vault/PasswordHistoryDialog";
import { Card, IconButton, SegmentedControl, TextInput, Textarea } from "../../ui";
import TotpSection, { type TotpSectionProps } from "./TotpSection";
import SavedSecretNote from "../SavedSecretNote";
import { hasSecret, typeSecret, type SecretDraft } from "../../../lib/savedSecret";

interface CredentialsTabProps extends TotpSectionProps {
  entryType: EntryType;
  username: string;
  setUsername: (v: string) => void;
  password: SecretDraft;
  setPassword: (v: SecretDraft) => void;
  domain: string;
  setDomain: (v: string) => void;
  privateKey: SecretDraft;
  setPrivateKey: (v: SecretDraft) => void;
  credentialId: string | null;
  credentialName: string | null;
  onShowCredentialPicker: () => void;
  isConnection: boolean;
  isEditing: boolean;
  entryId?: string | null;
  entryName?: string;
  // Credential sub-type props (for entry_type === "credential")
  credentialType?: CredentialType | null;
  publicKey?: string;
  setPublicKey?: (v: string) => void;
  fingerprint?: string;
  setFingerprint?: (v: string) => void;
  onCredentialTypeChange?: (type: CredentialType) => void;
  // SSH auth method (for SSH entries or credentials with both key+password)
  sshAuthMethod?: string | null;
  onSshAuthMethodChange?: (method: string | null) => void;
  // Validation
  usernameRequired?: boolean;
}


/** Room for the buttons inside the field's right edge. */
const TRAILING_PADDING = 80;

const DEFAULT_AUTH = "default";

const SSH_AUTH_OPTIONS = [
  { value: DEFAULT_AUTH, label: "Default" },
  { value: "key", label: "SSH Key" },
  { value: "password", label: "Password" },
];

export default function CredentialsTab({
  entryType,
  username,
  setUsername,
  password,
  setPassword,
  domain,
  setDomain,
  privateKey,
  setPrivateKey,
  credentialId,
  credentialName,
  onShowCredentialPicker,
  isConnection,
  isEditing,
  entryId,
  entryName,
  credentialType,
  publicKey,
  setPublicKey,
  fingerprint,
  setFingerprint,
  onCredentialTypeChange,
  sshAuthMethod,
  onSshAuthMethodChange,
  usernameRequired,
  ...totp
}: CredentialsTabProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordHistory, setShowPasswordHistory] = useState(false);
  const [showPrivateKey, setShowPrivateKey] = useState(false);
  const passwordId = useId();
  const privateKeyId = useId();
  const publicKeyId = useId();

  const isSshKey = entryType === "credential" && credentialType === "ssh_key";
  const showTotpSection = !isSshKey && !!totp.setTotpSecret;
  const showUsername = entryType !== "vnc";
  // A plain password has no use for a key, but one that already holds a key keeps showing it.
  const showPrivateKeyField = entryType === "ssh" || (entryType === "credential" && (credentialType === "ssh_key" || hasSecret(privateKey)));
  const showDomain = entryType === "credential";

  const handleCopyPublicKey = async () => {
    if (!publicKey) return;
    try {
      await navigator.clipboard.writeText(publicKey);
      toast.success("Public key copied to clipboard");
    } catch (err) {
      console.error("Failed to copy the public key:", err);
      toast.error("Could not copy the public key");
    }
  };

  return (
    <div className="space-y-4">
      {showUsername && !isSshKey && (
        <Field label="Username" required={usernameRequired}>
          <TextInput
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            invalid={Boolean(usernameRequired && !username.trim())}
          />
        </Field>
      )}

      {!isSshKey && (
        <Field label="Password" group htmlFor={passwordId}>
          <div className="relative">
            <TextInput
              id={passwordId}
              type={showPassword ? "text" : "password"}
              value={password.typed}
              onChange={(e) => setPassword(typeSecret(password, e.target.value))}
              style={{ paddingRight: TRAILING_PADDING }}
            />
            <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1">
              <PasswordGenerateButton onPasswordGenerated={(v) => setPassword(typeSecret(password, v))} />
              {isEditing && entryId && (
                <IconButton size="sm" icon="history" label="Password history" onClick={() => setShowPasswordHistory(true)} />
              )}
              <IconButton
                size="sm"
                icon={showPassword ? "eyeOff" : "eye"}
                label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}
              />
            </div>
          </div>
          <SavedSecretNote draft={password} what="password" onChange={setPassword} />
        </Field>
      )}

      {showDomain && !isSshKey && (
        <Field label="Domain">
          <TextInput value={domain} onChange={(e) => setDomain(e.target.value)} />
        </Field>
      )}

      {showTotpSection && <TotpSection {...totp} />}

      {showPrivateKeyField && (
        <Field label="Private Key" group htmlFor={privateKeyId}>
          <div className="relative">
            <Textarea
              id={privateKeyId}
              value={privateKey.typed}
              onChange={(e) => setPrivateKey(typeSecret(privateKey, e.target.value))}
              rows={3}
              className={`font-mono ${!showPrivateKey && privateKey.typed ? "blur-sm select-none focus:blur-none focus:select-auto" : ""}`}
              style={{ resize: "none", paddingRight: TRAILING_PADDING }}
            />
            <div className="absolute right-1 top-1 flex items-center gap-1">
              <SshKeyGenerateButton
                onKeyGenerated={(key) => setPrivateKey(typeSecret(privateKey, key))}
                onFullKeyGenerated={(result) => {
                  setPrivateKey(typeSecret(privateKey, result.privateKey));
                  setPublicKey?.(result.publicKey);
                  setFingerprint?.(result.fingerprint);
                  onCredentialTypeChange?.("ssh_key");
                }}
              />
              <IconButton
                size="sm"
                icon={showPrivateKey ? "eyeOff" : "eye"}
                label={showPrivateKey ? "Hide private key" : "Show private key"}
                onClick={() => setShowPrivateKey(!showPrivateKey)}
              />
            </div>
          </div>
          <SavedSecretNote draft={privateKey} what="private key" onChange={setPrivateKey} />
        </Field>
      )}

      {/* Shown for SSH entries when both a key and a password are present */}
      {(entryType === "ssh" || entryType === "credential") && hasSecret(privateKey) && hasSecret(password) && onSshAuthMethodChange && (
        <Card className="space-y-3">
          <p className="text-meta font-semibold text-ink-muted">SSH Authentication</p>
          <SegmentedControl
            options={SSH_AUTH_OPTIONS}
            value={sshAuthMethod ?? DEFAULT_AUTH}
            onChange={(v) => onSshAuthMethodChange(v === DEFAULT_AUTH ? null : v)}
            className="w-full [&>button]:flex-1 [&>button]:justify-center"
          />
          <p className="text-meta text-ink-muted">
            Choose which method to use when connecting. &ldquo;Default&rdquo; uses the global setting from Settings.
          </p>
        </Card>
      )}

      {isSshKey && setPublicKey && (
        <Card className="space-y-3">
          <p className="text-meta font-semibold text-ink-muted">SSH Key Metadata</p>
          <Field label="Public Key" group htmlFor={publicKeyId}>
            <div className="relative">
              <Textarea
                id={publicKeyId}
                value={publicKey ?? ""}
                onChange={(e) => setPublicKey(e.target.value)}
                rows={2}
                className="font-mono"
                style={{ resize: "none", paddingRight: 32 }}
              />
              {publicKey && (
                <IconButton size="sm" icon="copy" label="Copy public key" onClick={handleCopyPublicKey} className="absolute right-1 top-1" />
              )}
            </div>
          </Field>
          <Field label="Fingerprint">
            <TextInput value={fingerprint ?? ""} readOnly className="cursor-default font-mono" />
          </Field>
        </Card>
      )}

      {isConnection && (
        <Field label="Linked Credential" group>
          <button
            type="button"
            onClick={onShowCredentialPicker}
            className="h-control w-full rounded border border-input-border bg-input px-1.5 text-left text-body text-(--c-input-fg) hover:border-(--c-control-border)"
          >
            {credentialId
              ? credentialName ?? "Unknown credential"
              : <span className="text-(--c-input-placeholder)">None (use inline credentials)</span>}
          </button>
        </Field>
      )}
      {showPasswordHistory && entryId && (
        <PasswordHistoryDialog
          entryId={entryId}
          entryName={entryName ?? "Entry"}
          onClose={() => setShowPasswordHistory(false)}
        />
      )}
    </div>
  );
}
