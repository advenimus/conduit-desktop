// What the window holds for the signed-in account goes once that account ends: it signed out, or
// another account took its place. Nothing one account typed, opened or searched shows to the next.

import { useAuthStore } from "../stores/authStore";
import { useChatStore } from "../stores/chatStore";
import { useChatListStore } from "../stores/chatListStore";
import { useChatListUiStore } from "../stores/chatListUiStore";
import { useScheduledChatsStore } from "../stores/scheduledChatsStore";
import { useArticleTabsStore } from "../stores/articleTabsStore";
import { useTerminalChatStore } from "../stores/terminalChatStore";
import { useTeamStore } from "../stores/teamStore";
import { useVaultStore } from "../stores/vaultStore";

/** The account ended. Local mode, which never signed in, is no account; signing in from it ends nothing. */
export function accountEnded(before: string | null, after: string | null): boolean {
  return before !== null && after !== before;
}

const accountOf = (state: ReturnType<typeof useAuthStore.getState>): string | null => state.user?.id ?? null;

/**
 * Follows the signed-in account. It runs as the account changes, before any screen draws again, so the
 * next account's screens never start from what the last one left.
 */
export function followAccount(): () => void {
  useChatStore.getState().followAccount(accountOf(useAuthStore.getState()), false);
  return useAuthStore.subscribe((state, prev) => {
    const before = accountOf(prev);
    const after = accountOf(state);
    if (before === after) return;
    const ended = accountEnded(before, after);
    useChatStore.getState().followAccount(after, ended);
    if (!ended) return;
    useChatListStore.getState().endAccount();
    useChatListUiStore.getState().endAccount();
    useScheduledChatsStore.getState().endAccount();
    useArticleTabsStore.getState().endAccount();
    useTerminalChatStore.getState().endAccount();
    useTeamStore.getState().reset();
    useVaultStore.getState().setAutoConnectError(null);
  });
}
