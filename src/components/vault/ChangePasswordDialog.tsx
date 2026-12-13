import { useState } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { useSyncStore } from "../../stores/syncStore";
import { toast } from "../common/Toast";
import { useVaultStore } from "../../stores/vaultStore";
import { namedOpenVaults } from "../vault-panel/named-vaults";
import { MIN_MASTER_PASSWORD_LENGTH } from "../../../electron/services/vault/master-password-rules";
import { Button, Callout, Checkbox, Dialog, FormField, IconButton, TextInput } from "../ui";

interface ChangePasswordDialogProps {
  /** The open personal vault whose password changes: the one the menu was opened on, not the vault in front. */
  vaultId: string;
  onClose: () => void;
}

function vaultNameOf(vaultId: string): string {
  return namedOpenVaults(useVaultStore.getState().openVaults).find((v) => v.id === vaultId)?.name ?? "the vault";
}

export default function ChangePasswordDialog({ vaultId, onClose }: ChangePasswordDialogProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [eraseDeleted, setEraseDeleted] = useState(false);
  // Only the sync engine's password change can erase graves (spec 4.7, 4.8 step 6).
  const engineSync = useSyncStore((s) => s.state?.vault?.engine === true);

  const passwordTooShort = newPassword.length > 0 && newPassword.length < MIN_MASTER_PASSWORD_LENGTH;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const isValid =
    currentPassword.length > 0 &&
    newPassword.length >= MIN_MASTER_PASSWORD_LENGTH &&
    newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    setLoading(true);
    setError(null);

    try {
      await invoke("vault_change_password", {
        vaultId,
        currentPassword,
        newPassword,
        eraseRecentlyDeleted: engineSync && eraseDeleted,
      });
      toast.success(`Master password of ${vaultNameOf(vaultId)} changed`);
      onClose();
    } catch (err) {
      // invoke() rejects with an Error, so its message is the reason (a wrong current password, say).
      setError(errorText(err, "Failed to change password"));
      setLoading(false);
    }
  };

  return (
    <Dialog
      open
      title="Change Password"
      description="Update the master password for this vault"
      icon="lock"
      width={420}
      hideClose
      closeOnEscape={false}
      onClose={onClose}
      onSubmit={(e) => void handleSubmit(e)}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!isValid} loading={loading}>
            Change Password
          </Button>
        </>
      }
    >
      <FormField label="Current Password">
        <PasswordField
          value={currentPassword}
          onChange={(value) => {
            setCurrentPassword(value);
            setError(null);
          }}
          placeholder="Enter current password"
          shown={showCurrent}
          onToggle={() => setShowCurrent(!showCurrent)}
          autoFocus
        />
      </FormField>

      <FormField
        label="New Password"
        description={
          passwordTooShort ? <span className="text-warning">Password must be at least {MIN_MASTER_PASSWORD_LENGTH} characters</span> : undefined
        }
      >
        <PasswordField
          value={newPassword}
          onChange={(value) => {
            setNewPassword(value);
            setError(null);
          }}
          placeholder="Enter new password"
          shown={showNew}
          onToggle={() => setShowNew(!showNew)}
        />
      </FormField>

      <FormField
        label="Confirm New Password"
        description={passwordsMismatch ? <span className="text-warning">Passwords do not match</span> : undefined}
      >
        <PasswordField
          value={confirmPassword}
          onChange={(value) => {
            setConfirmPassword(value);
            setError(null);
          }}
          placeholder="Confirm new password"
          shown={showConfirm}
          onToggle={() => setShowConfirm(!showConfirm)}
        />
      </FormField>

      {engineSync && (
        <Checkbox checked={eraseDeleted} onChange={setEraseDeleted} className="text-label text-ink-muted">
          Also permanently delete items in Recently deleted, on every device. Recommended if your old
          password may have leaked.
        </Checkbox>
      )}

      {error && <Callout tone="danger">{error}</Callout>}
    </Dialog>
  );
}

interface PasswordFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  shown: boolean;
  onToggle: () => void;
  autoFocus?: boolean;
}

function PasswordField({ value, onChange, placeholder, shown, onToggle, autoFocus }: PasswordFieldProps) {
  return (
    <TextInput
      type={shown ? "text" : "password"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoFocus={autoFocus}
      trailing={
        <IconButton
          size="sm"
          icon={shown ? "eyeOff" : "eye"}
          label={shown ? "Hide password" : "Show password"}
          onClick={onToggle}
          tabIndex={-1}
        />
      }
    />
  );
}
