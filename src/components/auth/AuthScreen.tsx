import { useState } from "react";
import { useAppIcon } from "../../hooks/useAppIcon";
import { useAuthStore } from "../../stores/authStore";
import { Button, Callout, Spinner, TextLink } from "@conduit/design-system";

export default function AuthScreen() {
  const appIcon = useAppIcon();
  const [waitingForBrowser, setWaitingForBrowser] = useState(false);
  const { openLogin, openSignup, enterLocalMode, error } = useAuthStore();

  const handleSignIn = () => {
    openLogin();
    setWaitingForBrowser(true);
  };

  const handleSignUp = () => {
    openSignup();
    setWaitingForBrowser(true);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-sheet px-6 py-8">
      <div className="w-full max-w-90 text-center">
        <img src={appIcon} alt="" className="mx-auto mb-5 size-12" />
        <h1 className="text-display font-semibold text-ink">Conduit</h1>
        <p className="mt-2 text-body text-ink-secondary">Chat with your AI agent. You stay in charge.</p>

        {error && (
          <Callout tone="danger" className="mt-6 text-left">
            {error}
          </Callout>
        )}

        {/* Both states take the same height, so the mark stays where it is when the browser opens. */}
        {waitingForBrowser ? (
          <div className="mt-8 flex min-h-38 flex-col items-center">
            <p className="flex items-center gap-2 text-body text-ink">
              <Spinner size={16} className="text-ink-muted" />
              Finish signing in in your browser
            </p>
            <Button variant="link" className="mt-3" onClick={handleSignIn}>
              Open browser again
            </Button>
          </div>
        ) : (
          <div className="mt-8 flex min-h-38 flex-col items-center">
            <Button variant="primary" size="lg" fullWidth onClick={handleSignIn}>
              Sign in
            </Button>
            <p className="mt-4 text-body text-ink-muted">
              No account yet? <TextLink onClick={handleSignUp}>Create account</TextLink>
            </p>
            <p className="mt-1 text-meta text-ink-muted">New accounts start with a 30-day free trial of Pro</p>
            <Button variant="ghost" className="mt-6" onClick={enterLocalMode}>
              Continue without signing in
            </Button>
          </div>
        )}

        <p className="mt-10 text-meta text-ink-muted">Open source, Apache 2.0</p>
      </div>
    </div>
  );
}
