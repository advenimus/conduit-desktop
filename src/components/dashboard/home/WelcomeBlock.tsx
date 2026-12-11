import { showNewChat } from "../../../lib/showChat";
import { Button } from "../../ui";

/** Shown instead of Home while no open vault has entries or folders. */
export default function WelcomeBlock() {
  return (
    <div className="flex-1 flex items-center justify-center bg-editor h-full">
      <div className="text-center max-w-md">
        <h2 className="text-title text-ink mb-2">Welcome to Conduit</h2>
        <p className="text-body text-ink-muted mb-6">
          Start a chat and ask an agent to set up or check a computer for you, or add the first computer to your vault.
        </p>
        <div className="flex gap-3 justify-center">
          <Button variant="primary" onClick={showNewChat}>
            Start a chat
          </Button>
          <Button variant="secondary" onClick={() => document.dispatchEvent(new CustomEvent("conduit:new-entry"))}>
            New Entry
          </Button>
          <Button variant="secondary" onClick={() => document.dispatchEvent(new CustomEvent("conduit:quick-connect"))}>
            Quick Connect
          </Button>
        </div>
      </div>
    </div>
  );
}
