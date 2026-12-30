import { ScheduleFacts, scheduleQuestionTitle, type ScheduleInQuestion } from "./ScheduleInQuestion";
import { ActionText, actionText } from "./ActionText";
import { Fact, FactList, InlineCode, type IconSource } from "@conduit/design-system";
import { reasonWhy, type ToolCallReason } from "../../../electron/services/chats/question-words";
import type { ShownReason } from "../../../electron/services/secrets/shown-reason";
import { EXTERNAL_AGENTS_PLACE } from "../../../electron/services/settings-pages";

const LABEL = "text-meta text-ink-muted";
const WHY = "text-meta text-ink-muted";
const ALWAYS_ASKS = "This action always asks, in every approval mode.";

export type Choice = "once" | "asset_in_chat" | "deny";

export interface RevealDetail {
  type: "reveal";
  secret_kind: "credential" | "secret";
  target_id: string;
  target_name: string;
  owner_name: string | null;
  purpose: string;
}

export type SecretPart = "value" | "username" | "password" | "totp" | "login";

export interface SecretInQuestion {
  secret_kind: "credential" | "secret";
  target_id: string;
  target_name: string;
  owner_name: string | null;
  part: SecretPart;
}

/** Typing a stored secret where the agent could read it: off its asset, or on its asset where it shows. */
export interface TypeSecretDetail {
  type: "type_secret";
  /** Set when every secret goes to its own asset: how the agent could read it back there. */
  reason?: ShownReason;
  secrets: SecretInQuestion[];
  destination: { kind: "session" | "new_connection"; name: string; connection_type: string; address: string | null };
  /** The text the secret is typed in, whole, with its ref in place of the value. */
  summary?: string | null;
  summary_cut?: boolean;
}

/** An external agent's tool call that the external agent approval mode asks about. */
export interface ToolCallDetail {
  type: "tool_call";
  tool: string;
  tool_class: "look" | "act" | "always-ask";
  target: string | null;
  /** What the call would do, whole. */
  summary: string | null;
  /** True when the summary is longer than a short view (tray, phone) shows whole. */
  summary_cut?: boolean;
  /** The scheduled chat a call creates, changes or deletes, as it would be after the call. */
  schedule?: ScheduleInQuestion;
  reason?: ToolCallReason;
}

/** A question from the main process's approval queue (electron/services/approval-queue.ts). */
export interface Question {
  request_id: string;
  kind: "normal" | "always_ask";
  choices: Choice[];
  vault: { id: string; name: string };
  agent_name: string | null;
  detail: RevealDetail | TypeSecretDetail | ToolCallDetail;
  /** The Conduit chat that asks; its question shows in that chat. Absent or null for an external agent. */
  chat?: { id: string; name: string } | null;
  /** The approval mode that asked, when a chat's mode did. */
  mode?: "ask" | "ask_for_changes" | "full_auto";
  /** True when an external agent asks: its name is only its own claim. */
  self_declared?: boolean;
  /** The chat's tool call the question is about: it opens on that call's row. Absent when it has none. */
  tool_call_id?: string;
}

/** The sign of a question, the same wherever it is asked: a lock when it is about a secret, else the hand. */
export const questionIcon = ({ detail }: Question): IconSource => (detail.type === "tool_call" ? "hand" : "lock");

/** No approval mode switches this question off, so its sign is red and Deny comes first. */
export const asksAlways = ({ kind }: Question): boolean => kind === "always_ask";

export { QUESTION_TITLES } from "../../../electron/services/chats/question-words";

const PART_LABELS: Record<SecretPart, string | null> = {
  value: null,
  password: null,
  username: "username",
  totp: "one-time code",
  login: "sign-in",
};

function nameWithOwner(target: string, owner: string | null): string {
  return actionText(owner ? `${target} on ${owner}` : target);
}

function secretLabel(secret: SecretInQuestion): string {
  const name = nameWithOwner(secret.target_name, secret.owner_name);
  const part = PART_LABELS[secret.part];
  return part ? `${name} (${part})` : name;
}

function RevealBody({ question, detail }: { question: Question; detail: RevealDetail }) {
  return (
    <>
      <p className="text-ink-secondary">
        <span className="text-ink">{actionText(question.agent_name ?? "An AI agent")}</span> wants to see the plain value of{" "}
        <span className="text-ink">{nameWithOwner(detail.target_name, detail.owner_name)}</span> in the vault{" "}
        <span className="text-ink">{question.vault.name}</span>.
      </p>
      <div className="flex flex-col gap-0.5 rounded-md bg-well px-3 py-2">
        <p className={LABEL}>Reason it gave</p>
        <p className="text-body text-ink allow-select">{actionText(detail.purpose)}</p>
      </div>
      <p className={WHY}>Agents can type this secret into its own asset without seeing it. Allow only if the value itself must be shown.</p>
    </>
  );
}

function LabeledAction({ label, summary, cut }: { label: string; summary: string; cut?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className={LABEL}>{label}</p>
      <ActionText summary={summary} cut={cut} />
    </div>
  );
}

function TypeSecretBody({ question, detail }: { question: Question; detail: TypeSecretDetail }) {
  const { destination } = detail;
  const where = destination.kind === "new_connection" ? "a new connection to a server it named" : "a session";
  return (
    <>
      <p className="text-ink-secondary">
        <span className="text-ink">{actionText(question.agent_name ?? "An AI agent")}</span> wants to type secrets from the
        vault <span className="text-ink">{question.vault.name}</span>{" "}
        {detail.reason ? "into their own asset, where it could read them back." : `into ${where} they do not belong to.`}
      </p>
      <FactList size="meta">
        <Fact label="Secrets">
          <ul className="text-ink">
            {detail.secrets.map((secret) => (
              <li key={`${secret.target_id}-${secret.part}`}>{secretLabel(secret)}</li>
            ))}
          </ul>
        </Fact>
        <Fact label="Typed into">
          <p className="text-ink">{actionText(destination.name)}</p>
          {destination.address && destination.address !== destination.name && <p>{actionText(destination.address)}</p>}
        </Fact>
      </FactList>
      {detail.summary && <LabeledAction label="What it would type" summary={detail.summary} cut={detail.summary_cut} />}
      <p className={WHY}>
        {detail.reason
          ? (reasonWhy(detail.reason) ?? ALWAYS_ASKS)
          : "Secrets are typed without asking only into the asset they belong to. Whoever controls this destination, including the agent, could read what is typed there."}
      </p>
    </>
  );
}

function ScheduleCallBody({ question, schedule }: { question: Question; schedule: ScheduleInQuestion }) {
  return (
    <>
      <p className="text-ink-secondary">
        <span className="text-ink">{actionText(question.agent_name ?? "An external agent")}</span> wants to{" "}
        {scheduleQuestionTitle(schedule).replace(/^./, (c) => c.toLowerCase()).replace(/\?$/, ".")}
      </p>
      <FactList size="meta">
        <ScheduleFacts schedule={schedule} />
      </FactList>
      <p className={WHY}>{ALWAYS_ASKS}</p>
    </>
  );
}

function ToolCallBody({ question, detail }: { question: Question; detail: ToolCallDetail }) {
  if (detail.schedule) return <ScheduleCallBody question={question} schedule={detail.schedule} />;
  return (
    <>
      <p className="text-ink-secondary">
        <span className="text-ink">{actionText(question.agent_name ?? "An external agent")}</span> wants to use{" "}
        <InlineCode>{detail.tool}</InlineCode>
        {detail.target && (
          <>
            {" "}on <span className="text-ink">{actionText(detail.target)}</span>
          </>
        )}{" "}
        in the vault <span className="text-ink">{question.vault.name}</span>.
      </p>
      {detail.summary && <LabeledAction label="What it would do" summary={detail.summary} cut={detail.summary_cut} />}
      <p className={WHY}>
        {detail.reason
          ? (reasonWhy(detail.reason) ?? ALWAYS_ASKS)
          : question.kind === "always_ask"
            ? ALWAYS_ASKS
            : `The external agent approval mode asks before this action. You can change the mode in ${EXTERNAL_AGENTS_PLACE}.`}
      </p>
    </>
  );
}

export function QuestionBody({ question }: { question: Question }) {
  const { detail } = question;
  if (detail.type === "reveal") return <RevealBody question={question} detail={detail} />;
  if (detail.type === "type_secret") return <TypeSecretBody question={question} detail={detail} />;
  return <ToolCallBody question={question} detail={detail} />;
}
