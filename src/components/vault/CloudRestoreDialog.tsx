import { useState } from "react";
import { useVaultStore } from "../../stores/vaultStore";
import { Button, Callout, Dialog, FormField, IconButton, TextInput } from "@conduit/design-system";

interface CloudRestoreDialogProps {
  onRestore: () => void;
  onCreateNew: () => void;
}

export default function CloudRestoreDialog({
  onRestore,
  onCreateNew,
}: CloudRestoreDialogProps) {
  const { restoreFromCloud, isLoading, error, clearError } = useVaultStore();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    try {
      await restoreFromCloud(password);
      onRestore();
    } catch {
      // Error is set in the store
    }
  };

  return (
    <Dialog
      open
      title="Restore your vault"
      width={384}
      hideClose
      closeOnEscape={false}
      onSubmit={(e) => void handleRestore(e)}
      footer={
        <>
          <Button onClick={onCreateNew}>Create new vault</Button>
          <Button type="submit" variant="primary" disabled={!password} loading={isLoading} loadingLabel="Restoring...">
            Restore from cloud
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p>Enter the master password of the vault backup saved in your account.</p>

        <FormField label="Master password">
          <TextInput
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your master password"
            autoFocus
            trailing={
              <IconButton
                size="sm"
                icon={showPassword ? "eyeOff" : "eye"}
                label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}
              />
            }
          />
        </FormField>

        {error && (
          <Callout tone="danger" size="sm">
            {error}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
