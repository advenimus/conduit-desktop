import { invoke } from "./electron";
import { closeActiveTab } from "./closeTab";
import { showNeighbourChat } from "./chatCycle";
import { openKnowledgeView } from "./openDashboard";
import { showNeedsYou, showNewChat } from "./showChat";
import { toast } from "../components/common/Toast";
import { confirmLockAll } from "../stores/lockWarningStore";
import { useChatListStore } from "../stores/chatListStore";
import { useChatListUiStore } from "../stores/chatListUiStore";
import { useMenuDialogStore } from "../stores/menuDialogStore";
import { isUnreportedId } from "../stores/open-vault-list";
import { useOpenSessionsStore, type OpenSession } from "../stores/openSessionsStore";
import { useShellStore } from "../stores/shellStore";
import { useVaultStore } from "../stores/vaultStore";

const fire = (name: string) => () => document.dispatchEvent(new CustomEvent(name));

/** How many of the sessions the user opened themselves. */
export function mySessionCount(sessions: readonly OpenSession[]): number {
  return sessions.filter((s) => s.openedBy.kind === "manual").length;
}

/** Cmd+W: the open tab closes; with no tab that can close, the window hides as its close button does. */
export function closeTabOrWindow(): void {
  if (!closeActiveTab()) void invoke("window_close").catch((err) => console.warn("[menu] could not close the window", err));
}

/** Lock All Vaults: the chats that would pause are named first, and the window stays in the app after. */
export async function lockAllVaultsAsked(): Promise<void> {
  const ids = useVaultStore.getState().openVaults.map((v) => v.id).filter((id) => !isUnreportedId(id));
  if (ids.length === 0) return;
  if (!(await confirmLockAll(ids))) return;
  await useVaultStore.getState().lockAllVaults();
}

function showScheduledChats(): void {
  useShellStore.getState().showChats();
  useChatListStore.getState().setView("all");
  useChatListUiStore.setState({ showScheduled: true });
}

function askCloseMySessions(): void {
  if (mySessionCount(useOpenSessionsStore.getState().sessions) === 0) toast.info("You have no sessions open");
  else useMenuDialogStore.getState().show("close_my_sessions");
}

const ACTIONS: Readonly<Record<string, () => void>> = {
  "new-chat": showNewChat,
  "new-terminal": fire("conduit:new-terminal"),
  "quick-connect": fire("conduit:quick-connect"),
  "close-tab": closeTabOrWindow,
  "toggle-chats": () => useShellStore.getState().toggleChats(),
  "toggle-vaults": () => useShellStore.getState().toggleVaults(),
  "needs-you": showNeedsYou,
  "scheduled-chats": showScheduledChats,
  knowledge: openKnowledgeView,
  "next-chat": () => showNeighbourChat(1),
  "previous-chat": () => showNeighbourChat(-1),
  "next-tab": fire("conduit:next-tab"),
  "previous-tab": fire("conduit:prev-tab"),
  "split-right": fire("conduit:split-right"),
  "split-down": fire("conduit:split-down"),
  "lock-vault": () => void lockAllVaultsAsked(),
  "sign-out": () => useMenuDialogStore.getState().show("sign_out"),
  "close-my-sessions": askCloseMySessions,
  "keyboard-shortcuts": () => useMenuDialogStore.getState().show("keyboard_shortcuts"),
};

/** Runs a menu item that is about chats, panes, sessions or a stop; false for an action the app handles itself. */
export function runMenuAction(action: string): boolean {
  const run = ACTIONS[action];
  if (!run) return false;
  run();
  return true;
}
