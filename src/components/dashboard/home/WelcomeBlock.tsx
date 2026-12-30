import { Button, EntryChip, type EntryChipType } from "@conduit/design-system";
import { showNewChat } from "../../../lib/showChat";

/** What a vault can hold, shown as the drawings the person will see beside their own entries. */
const KINDS: readonly EntryChipType[] = ["ssh", "rdp", "vnc", "web", "credential"];

/** Shown instead of Home while no open vault has entries or folders. */
export default function WelcomeBlock() {
  return (
    <div data-cv-home-empty="" className="flex h-full flex-1 overflow-y-auto bg-sheet px-6 py-8">
      <div className="m-auto flex w-full max-w-md animate-arrive flex-col items-center text-center">
        <div className="flex gap-2.5">
          {KINDS.map((type) => (
            <EntryChip key={type} type={type} size="lg" />
          ))}
        </div>
        <h2 className="mt-6 text-title font-semibold text-ink">No entries yet</h2>
        <p className="mt-1.5 max-w-sm text-body text-balance text-ink-muted">Ask an agent to set up or check a computer for you, or add one yourself.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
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
