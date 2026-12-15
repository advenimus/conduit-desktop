import { useState } from "react";
import { useAppIcon } from "../../hooks/useAppIcon";
import { useAuthStore } from "../../stores/authStore";
import { Button, Callout, Spinner } from "../ui";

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
    <div className="flex min-h-screen items-center justify-center bg-editor px-6">
      <div className="w-full max-w-90">
        <img src={appIcon} alt="" className="mb-6 size-10" />
        <h1 className="text-display font-semibold text-ink">Conduit</h1>
        <p className="mt-1 text-body text-ink-secondary">Chat with your AI agent. You stay in charge.</p>

        {error && (
          <Callout tone="danger" className="mt-6">
            {error}
          </Callout>
        )}

        {waitingForBrowser ? (
          <div className="mt-8">
            <p className="flex items-center gap-2 text-body text-ink">
              <Spinner size={16} className="text-ink-muted" />
              Finish signing in in your browser
            </p>
            <Button variant="link" className="mt-3" onClick={handleSignIn}>
              Open browser again
            </Button>
          </div>
        ) : (
          <div className="mt-8">
            <Button variant="primary" size="lg" fullWidth onClick={handleSignIn}>
              Sign in
            </Button>
            <p className="mt-3 text-body text-ink-muted">
              No account yet?{" "}
              <Button variant="link" onClick={handleSignUp}>
                Create account
              </Button>
            </p>
            <p className="mt-1 text-meta text-ink-muted">New accounts start with a 30-day free trial of Pro</p>
            <Button variant="link" className="mt-6 text-ink-secondary! hover:text-ink!" onClick={enterLocalMode}>
              Continue without signing in
            </Button>
          </div>
        )}

        <p className="mt-12 text-meta text-ink-muted">Open source, Apache 2.0</p>
      </div>
    </div>
  );
}
