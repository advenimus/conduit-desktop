import { useEffect, type ReactNode } from "react";
import { selectLeftPane, selectVaultsVisible, useShellStore } from "../../stores/shellStore";
import ChatsPane from "./shell/ChatsPane";
import SideRail from "./shell/SideRail";
import VaultPane from "./shell/VaultPane";
import ChatListDialogs from "../chat-list/ChatListDialogs";

export type VaultPlacement = "pane" | "rail";

interface AppShellProps {
  /** The open sessions and their tabs. */
  middle: ReactNode;
  renderVaults: (placement: VaultPlacement) => ReactNode;
}

/** Chats on the left, sessions in the middle, vaults on the right; on a narrow window the sides share one rail. */
export default function AppShell({ middle, renderVaults }: AppShellProps) {
  const left = useShellStore(selectLeftPane);
  const vaultsVisible = useShellStore(selectVaultsVisible);

  // Sessions measure their space on this event: RDP, VNC and terminals resize, web views move.
  useEffect(() => {
    document.dispatchEvent(new CustomEvent("conduit:layout-changed"));
  }, [left, vaultsVisible]);

  return (
    <div className="flex min-h-0 flex-1">
      {left === "chats" && <ChatsPane />}
      {left === "rail" && <SideRail vaults={renderVaults("rail")} />}
      <div data-cv-shell-slot="" className="flex min-w-0 flex-1">
        {middle}
      </div>
      {left !== "rail" && <VaultPane vaults={renderVaults("pane")} accountFooter={left === null} />}
      <ChatListDialogs />
    </div>
  );
}
