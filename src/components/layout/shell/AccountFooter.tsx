import { useState } from "react";
import { Badge, Button, IconButton } from "../../ui";
import SignOutConfirm from "../../auth/SignOutConfirm";
import { useAuthStore } from "../../../stores/authStore";
import { openHome } from "../../../lib/openHome";
import { openKnowledgeView } from "../../../lib/openDashboard";
import { withShortcut } from "../../../lib/shortcutLabel";

const openSettings = (detail?: { tab: string }) => document.dispatchEvent(new CustomEvent("conduit:settings", { detail }));

/** What belongs to the app and the person, not to one vault: Home, Knowledge, Settings, and who is signed in. */
export default function AccountFooter() {
  const { user, authMode, signOut } = useAuthStore();
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);

  return (
    <div data-cv-account-footer="" className="shrink-0 border-t border-divider">
      <div className="flex h-8 items-center gap-1 px-2">
        <IconButton icon="home" label="Home" onClick={openHome} />
        <IconButton icon="notes" label="Knowledge" onClick={openKnowledgeView} />
        <IconButton icon="settings" label="Settings" title={withShortcut("Settings", { key: "," })} onClick={() => openSettings()} />
      </div>
      {user ? (
        <div className="flex h-8 items-center justify-between gap-2 border-t border-divider px-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => openSettings({ tab: "account" })}
              className="min-w-0 truncate text-left text-label text-ink-muted hover:text-ink hover:underline"
              title="Account Settings"
            >
              {user.email}
            </button>
            {authMode === "cached" && (
              <Badge tone="warning" className="shrink-0">
                offline
              </Badge>
            )}
          </div>
          <IconButton icon="logout" tone="danger" label="Sign Out" onClick={() => setConfirmingSignOut(true)} />
          {confirmingSignOut && (
            <SignOutConfirm
              onCancel={() => setConfirmingSignOut(false)}
              onConfirm={async () => {
                setConfirmingSignOut(false);
                await signOut();
              }}
            />
          )}
        </div>
      ) : authMode === "local" ? (
        <div className="border-t border-divider px-2 py-1.5">
          <Button variant="link" size="sm" icon="login" onClick={() => useAuthStore.getState().exitToSignIn()}>
            Sign in to start a free Pro trial
          </Button>
        </div>
      ) : null}
    </div>
  );
}
