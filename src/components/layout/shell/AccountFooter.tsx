import { useState } from "react";
import { Tag, Button, IconButton } from "@conduit/design-system";
import SignOutConfirm from "../../auth/SignOutConfirm";
import { useAuthStore } from "../../../stores/authStore";
import { withShortcut } from "../../../lib/shortcutLabel";

const SIGN_IN_LABEL = "Sign in to start a free Pro trial";

const openSettings = (detail?: { tab: string }) => document.dispatchEvent(new CustomEvent("conduit:settings", { detail }));

/** Who is signed in, then Settings and Sign out: what belongs to the app and the person, not to one vault, in one band. Home is a pinned tab, so it needs no button here. */
export default function AccountFooter() {
  const { user, authMode, signOut } = useAuthStore();
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);

  return (
    <div data-cv-account-footer="" className="flex h-8 shrink-0 items-center gap-1 border-t border-hairline pr-1 pl-3">
      <div data-cv-account-line="" className="flex min-w-0 flex-1 items-center gap-2">
        {user ? (
          <>
            {/* The words, and not the button's box, stand on the pane's left edge. */}
            <Button variant="ghost" size="sm" title="Account settings" className="-ml-2.25 min-w-0" onClick={() => openSettings({ tab: "account" })}>
              <span className="min-w-0 truncate">{user.email}</span>
            </Button>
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
