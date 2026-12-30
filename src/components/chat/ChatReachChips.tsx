import { Fragment, useRef, useState } from "react";
import { Button, IconSlot, Popover, cx } from "@conduit/design-system";
import { CONTROL_WORDS } from "./composerControl";
import ControlArrow from "./ControlArrow";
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
          {i > 0 && <span className="-ml-1.5">,</span>}
          <span data-cv-chat-reach-chip="" title={chip.title} className="min-w-0 max-w-32 truncate whitespace-nowrap">
            {chip.name}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** A vault icon, with the words beside it where the box is wide enough. */
function Label() {
  return (
    <>
      <IconSlot icon="shieldLock" className="shrink-0 text-ink-muted" />
      <span className="shrink-0 whitespace-nowrap text-ink-muted @max-[32rem]:sr-only">Can reach</span>
    </>
  );
}

/** The vaults the chat can reach, a quiet button in the message box; a chat running here changes them from it. */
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
      <span data-cv-chat-reach="" className={cx(CONTROL_WORDS, "h-control-sm shrink-[4] px-2 text-meta text-ink-secondary")} aria-label={`Can reach: ${names}`}>
        <Label />
        <Chips reach={reach} />
      </span>
    );
  }
  return (
    <>
      <Button
        ref={anchor}
        variant="ghost"
        size="sm"
        data-cv-chat-reach=""
        aria-label={`Can reach: ${names}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="min-w-0 shrink-[4]"
      >
        <span className={CONTROL_WORDS}>
          <Label />
          <Chips reach={reach} />
          <ControlArrow />
        </span>
      </Button>
      <Popover role="dialog" aria-label="Can reach" anchorRef={anchor} open={open} onClose={() => setOpen(false)}>
        <ChatReachPicker reach={reach} onChange={change} framed={false} />
      </Popover>
    </>
  );
}
