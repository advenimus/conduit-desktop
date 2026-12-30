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

export type ActivityProvider = "claude" | "codex";
export type ActivityKind = "tool" | "secret" | "memory" | "schedule" | "phone";
export type ActivityOutcome = "allowed" | "denied" | "blocked" | "failed";
export type ActivityMode = "ask" | "ask_for_changes" | "full_auto";

export interface ActivityAsked {
  readonly kind: "normal" | "always_ask";
  readonly about: "tool_call" | "reveal" | "type_secret";
  readonly mode: ActivityMode | null;
}

export interface ActivityAnswerSource {
  readonly via: "window" | "notice" | "phone" | "conduit";
  readonly phone: string | null;
  /** The phone's key signed it: Face ID, Touch ID or the passcode. */
  readonly verified: boolean;
}

export interface ActivityRecord {
  readonly id: string;
  readonly at: number;
  readonly duration_ms: number;
  readonly agent: { readonly caller: "conduit" | "terminal" | "outside" | "remote"; readonly name: string | null; readonly self_declared: boolean };
  readonly chat_id: string | null;
  readonly chat_name: string | null;
  readonly provider: ActivityProvider | null;
  readonly tool: string;
  readonly request: string;
  readonly tool_class: "look" | "act" | "always-ask" | null;
  readonly vault: { readonly id: string; readonly name: string; readonly kind: "personal" | "team" } | null;
  readonly asset: { readonly id: string | null; readonly name: string | null; readonly session_id: string | null } | null;
  readonly summary: string | null;
  readonly result: ActivityResult;
  readonly error_code: string | null;
  readonly approval: ActivityApproval;
  readonly asked: ActivityAsked | null;
  readonly answered_by: ActivityAnswerSource | null;
  readonly kinds: readonly ActivityKind[];
  readonly outcome: ActivityOutcome;
  readonly was_asked: boolean;
  /** The chat's title now; null when the chat is gone or the record names none. */
  readonly chat_title: string | null;
}

/** saved: kept on this computer, encrypted. not_saved: kept only until the app quits. unreadable: the saved log can't be opened. */
export type ActivityStatus = "saved" | "not_saved" | "unreadable";

export interface AgentActivityResponse {
  readonly status: ActivityStatus;
  readonly skipped: number;
  /** Places where a saved record does not follow the one before it: something was taken out or moved. */
  readonly breaks: number;
  readonly page: {
    readonly items: readonly ActivityRecord[];
    readonly total: number;
    readonly hiddenLocked: number;
    readonly vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    readonly agents: readonly string[];
    readonly providers: readonly ActivityProvider[];
  };
}

export type AgentActivityRequest = {
  readonly vault_id?: string;
  readonly agent?: string;
  readonly provider?: ActivityProvider;
  readonly outcome?: ActivityOutcome;
  readonly asked?: boolean;
  readonly kind?: ActivityKind;
  readonly chat_id?: string;
  readonly search?: string;
  readonly offset?: number;
  readonly limit?: number;
};
