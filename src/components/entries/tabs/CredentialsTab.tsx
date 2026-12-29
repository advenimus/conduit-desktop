import { useId, useState } from "react";
import type { EntryType } from "../../../types/entry";
import type { CredentialType } from "../../../types/credential";
import Field from "../Field";
import PasswordGenerateButton from "../../tools/PasswordGenerateButton";
import SshKeyGenerateButton from "../../tools/SshKeyGenerateButton";
import { toast } from "../../common/Toast";
import PasswordHistoryDialog from "../../vault/PasswordHistoryDialog";
import { Hint, IconButton, SegmentedControl, TextInput, Textarea } from "@conduit/design-system";
import TotpSection, { type TotpSectionProps } from "./TotpSection";
import SavedSecretNote from "../SavedSecretNote";
import CredentialField from "./CredentialField";
import { useFieldError } from "../useFieldError";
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
  /** A save was tried: required fields show their errors even if never visited. */
  showErrors?: boolean;
}

/** A key is long whatever its box, so both boxes show the same few lines of it. */
const KEY_ROWS = 4;

const DEFAULT_AUTH = "default";

const SSH_AUTH_OPTIONS = [
  { value: DEFAULT_AUTH, label: "Default" },
  { value: "key", label: "SSH key" },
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
  showErrors = false,
  ...totp
}: CredentialsTabProps) {
  const usernameError = useFieldError(showErrors, Boolean(usernameRequired && !username.trim()));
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
            onBlur={usernameError.onBlur}
            invalid={usernameError.shown}
          />
        </Field>
      )}

      {!isSshKey && (
        <Field label="Password" group htmlFor={passwordId}>
          <TextInput
            id={passwordId}
            type={showPassword ? "text" : "password"}
            value={password.typed}
            onChange={(e) => setPassword(typeSecret(password, e.target.value))}
            trailing={[
              <PasswordGenerateButton key="generate" onPasswordGenerated={(v) => setPassword(typeSecret(password, v))} />,
              isEditing && entryId && (
                <IconButton key="history" size="sm" icon="history" label="Password history" onClick={() => setShowPasswordHistory(true)} />
              ),
              <IconButton
                key="show"
                size="sm"
                icon={showPassword ? "eyeOff" : "eye"}
                label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}
              />,
            ]}
          />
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
        <Field label="Private key" group htmlFor={privateKeyId}>
          <Textarea
            id={privateKeyId}
            value={privateKey.typed}
            onChange={(e) => setPrivateKey(typeSecret(privateKey, e.target.value))}
            rows={KEY_ROWS}
            resizable={false}
            mono
            className={!showPrivateKey && privateKey.typed ? "blur-sm select-none focus:blur-none focus:select-auto" : undefined}
            trailing={[
              <SshKeyGenerateButton
                key="generate"
                onKeyGenerated={(key) => setPrivateKey(typeSecret(privateKey, key))}
                onFullKeyGenerated={(result) => {
                  setPrivateKey(typeSecret(privateKey, result.privateKey));
                  setPublicKey?.(result.publicKey);
                  setFingerprint?.(result.fingerprint);
                  onCredentialTypeChange?.("ssh_key");
                }}
              />,
              <IconButton
                key="show"
                size="sm"
                icon={showPrivateKey ? "eyeOff" : "eye"}
                label={showPrivateKey ? "Hide private key" : "Show private key"}
                onClick={() => setShowPrivateKey(!showPrivateKey)}
              />,
            ]}
          />
          <SavedSecretNote draft={privateKey} what="private key" onChange={setPrivateKey} />
        </Field>
      )}

      {/* Shown for SSH entries when both a key and a password are present */}
      {(entryType === "ssh" || entryType === "credential") && hasSecret(privateKey) && hasSecret(password) && onSshAuthMethodChange && (
        <Field label="Sign in with" group>
          <SegmentedControl
            options={SSH_AUTH_OPTIONS}
            value={sshAuthMethod ?? DEFAULT_AUTH}
            onChange={(v) => onSshAuthMethodChange(v === DEFAULT_AUTH ? null : v)}
          />
          <Hint className="mt-1">Default follows Settings.</Hint>
        </Field>
      )}

      {isSshKey && setPublicKey && (
        <>
          <Field label="Public key" group htmlFor={publicKeyId}>
            <Textarea
              id={publicKeyId}
              value={publicKey ?? ""}
              onChange={(e) => setPublicKey(e.target.value)}
              rows={KEY_ROWS}
              resizable={false}
              mono
              trailing={Boolean(publicKey) && <IconButton size="sm" icon="copy" label="Copy public key" onClick={handleCopyPublicKey} />}
            />
          </Field>
          <Field label="Fingerprint">
            <TextInput value={fingerprint ?? ""} readOnly mono className="cursor-default" />
          </Field>
        </>
      )}

      {isConnection && (
        <Field label="Linked credential" group>
          <CredentialField
            credentialId={credentialId}
            credentialName={credentialName}
            placeholder="None, use the entry's own login"
            onClick={onShowCredentialPicker}
          />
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
