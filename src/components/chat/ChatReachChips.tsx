import { Fragment, useRef, useState } from "react";
import { IconSlot, Popover } from "../ui";
import { toast } from "../common/Toast";
import { useVaultStore } from "../../stores/vaultStore";
import type { VaultReach } from "../../lib/chatEvents";
import { reachChips } from "../../lib/chatReach";
import ChatReachPicker from "./ChatReachPicker";

function Chips({ reach }: { reach: VaultReach }) {
  const openVaults = useVaultStore((s) => s.openVaults);
  return (
    <>
      {reachChips(reach, openVaults).map((chip, i) => (
        <Fragment key={chip.name}>
          {i > 0 && <span className="-ml-1 text-label text-ink-secondary">,</span>}
          <span data-cv-chat-reach-chip="" title={chip.title} className="min-w-0 max-w-32 truncate whitespace-nowrap text-label text-ink-secondary">
            {chip.name}
          </span>
        </Fragment>
      ))}
    </>
  );
}

const PILL = "flex h-6 min-w-0 shrink-[4] items-center gap-1 rounded-full border border-card-border px-2";

/** A vault icon, with the words beside it where the box is wide enough. */
function Label() {
  return (
    <>
      <IconSlot icon="shieldLock" size={12} className="shrink-0 text-ink-faint" />
      <span className="shrink-0 whitespace-nowrap text-meta text-ink-faint @max-[32rem]:sr-only">Can reach</span>
    </>
  );
}

/** The vaults the chat can reach, a pill in the message box; a chat running here changes them from it. */
export default function ChatReachChips({ reach, editable, onChange }: {
  reach: VaultReach;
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
      <span data-cv-chat-reach="" className={PILL} aria-label={`Can reach: ${names}`}>
        <Label />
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
        className={`${PILL} hover:bg-hover`}
      >
        <Label />
        <Chips reach={reach} />
        <IconSlot icon="chevronDown" size={12} className="shrink-0 text-ink-faint" />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)}>
        <ChatReachPicker reach={reach} onChange={change} />
      </Popover>
    </>
  );
}
