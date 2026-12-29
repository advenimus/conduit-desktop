import type { ReactNode } from "react";
import { useShellStore, type RailView } from "../../../stores/shellStore";
import { IconButton, SegmentedControl, type SegmentOption } from "@conduit/design-system";
import ChatList from "../../chat-list/ChatList";
import WaitingCount from "../../chat-list/WaitingCount";
import { FULL_WIDTH_SEGMENTS } from "../../tools/segments";
import PaneHeader from "./PaneHeader";
import AccountFooter from "./AccountFooter";
import PaneResizeHandle from "./PaneResizeHandle";

const RAIL_VIEWS: ReadonlyArray<SegmentOption<RailView>> = [
  {
    value: "chats",
    label: (
      <span className="flex items-center gap-1">
        Chats
        <WaitingCount />
      </span>
    ),
    icon: "message",
  },
  { value: "vaults", label: "Vaults", icon: "shieldLock" },
];

/** On a narrow window chats and vaults share this one rail, switched at its top. */
export default function SideRail({ vaults }: { vaults: ReactNode }) {
  const railView = useShellStore((s) => s.railView);
  const width = useShellStore((s) => s.vaultWidth);
  const setRailView = useShellStore((s) => s.setRailView);
  const hideRail = useShellStore((s) => s.hideRail);

  return (
    <aside
      aria-label="Chats and vaults"
      data-cv-shell-rail=""
      className="relative flex shrink-0 flex-col border-r border-hairline bg-canvas"
      style={{ width }}
    >
      <PaneHeader leadsWindow>
        <div className="flex-1" />
        <IconButton icon="sidebarHide" label="Hide chats and vaults" onClick={hideRail} />
      </PaneHeader>
      <div className="shrink-0 px-3 py-2">
        <SegmentedControl
          aria-label="Show in this panel"
          options={RAIL_VIEWS}
          value={railView}
          onChange={setRailView}
          className={FULL_WIDTH_SEGMENTS}
        />
      </div>
      <div hidden={railView !== "chats"} className="flex min-h-0 flex-1 flex-col [--row-surface:var(--c-canvas)]">
        <ChatList />
      </div>
      <div hidden={railView !== "vaults"} data-cv-shell-slot="" className="flex min-h-0 flex-1 flex-col">
        {vaults}
      </div>
      <AccountFooter />
      <PaneResizeHandle edge="right" />
    </aside>
  );
}
