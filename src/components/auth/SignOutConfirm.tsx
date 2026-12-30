import ConfirmDialog from "../common/ConfirmDialog";
import type { DialogLayer } from "@conduit/design-system";

interface SignOutConfirmProps {
  layer?: DialogLayer;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The one sign-out question, asked from the vaults panel and from Settings, Account. */
export default function SignOutConfirm({ layer, onConfirm, onCancel }: SignOutConfirmProps) {
  return (
    <ConfirmDialog
      title="Sign out of Conduit?"
      message="Open vaults lock and agents lose access to them. Chats that use those vaults pause until you sign in and unlock again."
      confirmLabel="Sign out"
      cancelLabel="Stay signed in"
      variant="danger"
      layer={layer}
      closeOnEscape
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
