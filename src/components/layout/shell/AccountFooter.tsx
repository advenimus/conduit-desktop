import { useState } from "react";
import { Tag, Button, IconButton } from "../../ui";
import SignOutConfirm from "../../auth/SignOutConfirm";
import { useAuthStore } from "../../../stores/authStore";
import { openKnowledgeView } from "../../../lib/openDashboard";
import { withShortcut } from "../../../lib/shortcutLabel";

const SIGN_IN_LABEL = "Sign in to start a free Pro trial";

const openSettings = (detail?: { tab: string }) => document.dispatchEvent(new CustomEvent("conduit:settings", { detail }));

/** Who is signed in, then Knowledge and Settings: what belongs to the app and the person, not to one vault, in one band. Home is a pinned tab, so it needs no button here. */
export default function AccountFooter() {
  const { user, authMode, signOut } = useAuthStore();
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);

  return (
    <div data-cv-account-footer="" className="flex h-8 shrink-0 items-center gap-1 border-t border-divider pr-2 pl-3">
      <div data-cv-account-line="" className="flex min-w-0 flex-1 items-center gap-2">
        {user ? (
          <>
            <button
              type="button"
              onClick={() => openSettings({ tab: "account" })}
              className="min-w-0 truncate text-left text-meta text-ink-muted hover:text-ink hover:underline"
              title="Account settings"
            >
              {user.email}
            </button>
            {authMode === "cached" && (
              <Tag tone="warning" className="shrink-0">
                Offline
              </Tag>
            )}
          </>
        ) : authMode === "local" ? (
          // Button centres its content, so the words truncate in their own span or a narrow pane cuts both ends.
          <Button variant="link" size="sm" title={SIGN_IN_LABEL} className="min-w-0 max-w-full" onClick={() => useAuthStore.getState().exitToSignIn()}>
            <span data-cv-sign-in-label="" className="min-w-0 truncate">{SIGN_IN_LABEL}</span>
          </Button>
        ) : null}
      </div>
      <IconButton icon="notes" label="Knowledge" onClick={openKnowledgeView} />
      <IconButton icon="settings" label="Settings" title={withShortcut("Settings", { key: "," })} onClick={() => openSettings()} />
      {user && <IconButton icon="logout" label="Sign out" onClick={() => setConfirmingSignOut(true)} />}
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
  );
}
