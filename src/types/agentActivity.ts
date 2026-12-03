/** What `agent_activity_list` returns (electron/services/action-log/agent-activity.ts). */

export type ActivityResult = "ran" | "denied" | "failed" | "refused";

export type ActivityApproval =
  | "none_needed"
  | "not_asked"
  | "once"
  | "asset_in_chat"
  | "denied"
  | "mode_ask"
  | "mode_ask_for_changes"
  | "mode_full_auto";

export interface ActivityRecord {
  readonly id: string;
  readonly at: number;
  readonly agent: { readonly caller: "conduit" | "terminal" | "outside" | "remote"; readonly name: string | null; readonly self_declared: boolean };
  readonly chat_id: string | null;
  readonly tool: string;
  readonly vault: { readonly id: string; readonly name: string; readonly kind: "personal" | "team" } | null;
  readonly asset: { readonly id: string | null; readonly name: string | null; readonly session_id: string | null } | null;
  readonly summary: string | null;
  readonly result: ActivityResult;
  readonly error_code: string | null;
  readonly approval: ActivityApproval;
}

/** saved: kept on this computer, encrypted. not_saved: kept only until the app quits. unreadable: the saved log can't be opened. */
export type ActivityStatus = "saved" | "not_saved" | "unreadable";

export interface AgentActivityResponse {
  readonly status: ActivityStatus;
  readonly skipped: number;
  readonly page: {
    readonly items: readonly ActivityRecord[];
    readonly total: number;
    readonly hiddenLocked: number;
    readonly vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    readonly agents: readonly string[];
  };
}

export type AgentActivityRequest = {
  readonly vault_id?: string;
  readonly agent?: string;
  readonly offset?: number;
  readonly limit?: number;
};
