import { useRef, useState } from "react";
import { Popover } from "../ui";
import { toast } from "../common/Toast";
import { useVaultStore } from "../../stores/vaultStore";
import type { ChatProvider, VaultReach } from "../../lib/chatEvents";
import { reachChips } from "../../lib/chatReach";
import ChatReachPicker from "./ChatReachPicker";

function Chips({ reach }: { reach: VaultReach }) {
  const openVaults = useVaultStore((s) => s.openVaults);
  return (
    <>
      {reachChips(reach, openVaults).map((chip) => (
        <span
          key={chip.name}
          data-cv-chat-reach-chip=""
          title={chip.title}
          className="flex h-6 max-w-40 shrink-0 items-center truncate whitespace-nowrap rounded border border-card-border px-2 text-label text-ink-secondary"
        >
          {chip.name}
        </span>
      ))}
    </>
  );
}

/** The vaults the chat can reach, in its header; a chat running here changes them from the chips. */
export default function ChatReachChips({ reach, provider, editable, onChange }: {
  reach: VaultReach;
  provider: ChatProvider;
  editable: boolean;
  onChange: (reach: VaultReach) => Promise<void>;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const openVaults = useVaultStore((s) => s.openVaults);
  const names = reachChips(reach, openVaults).map((c) => c.name).join(", ");
  const change = (next: VaultReach) => {
    onChange(next).catch((err) => toast.error("Could not change which vaults the chat can reach", err instanceof Error ? err.message : String(err)));
  };
  if (!editable) {
    return (
      <span data-cv-chat-reach="" className="flex shrink-0 items-center gap-1" aria-label={`Can reach: ${names}`}>
        <span className="shrink-0 whitespace-nowrap text-meta text-ink-faint">Can reach</span>
        <Chips reach={reach} />
      </span>
    );
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        data-cv-chat-reach=""
        aria-label={`Can reach: ${names}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex shrink-0 items-center gap-1 rounded px-1 hover:bg-hover"
      >
        <span className="shrink-0 whitespace-nowrap text-meta text-ink-faint">Can reach</span>
        <Chips reach={reach} />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)}>
        <ChatReachPicker reach={reach} provider={provider} onChange={change} />
      </Popover>
    </>
  );
}
