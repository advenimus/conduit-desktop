import { showNewChat } from "../../../lib/showChat";
import { Button } from "../../ui";

/** Shown instead of Home while no open vault has entries or folders. */
export default function WelcomeBlock() {
  return (
    <div data-cv-home-empty="" className="flex h-full flex-1 items-center justify-center bg-editor px-6">
      <div className="w-full max-w-90">
        <h2 className="text-title font-semibold text-ink">No entries yet</h2>
        <p className="mt-1 text-body text-ink-muted">Ask an agent to set up or check a computer for you, or add one yourself.</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant="primary" onClick={showNewChat}>
            Start a chat
          </Button>
          <Button onClick={() => document.dispatchEvent(new CustomEvent("conduit:new-entry"))}>New entry</Button>
          <Button onClick={() => document.dispatchEvent(new CustomEvent("conduit:quick-connect"))}>Quick Connect</Button>
        </div>
      </div>
    </div>
  );
}
