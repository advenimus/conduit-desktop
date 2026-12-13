import { ScheduleRows, scheduleQuestionTitle, type ScheduleInQuestion } from "./ScheduleInQuestion";
import { ActionText } from "./ActionText";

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

/** Typing a stored secret somewhere other than the asset it belongs to. */
export interface TypeSecretDetail {
  type: "type_secret";
  secrets: SecretInQuestion[];
  destination: { kind: "session" | "new_connection"; name: string; connection_type: string; address: string | null };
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
}

export const QUESTION_TITLES: Record<Question["detail"]["type"], string> = {
  reveal: "Show a secret to an agent?",
  type_secret: "Type a secret outside its asset?",
  tool_call: "Allow an external agent's action?",
};

const PART_LABELS: Record<SecretPart, string | null> = {
  value: null,
  password: null,
  username: "username",
  totp: "one-time code",
  login: "sign-in",
};

function nameWithOwner(target: string, owner: string | null): string {
  return owner ? `${target} on ${owner}` : target;
}

function secretLabel(secret: SecretInQuestion): string {
  const name = nameWithOwner(secret.target_name, secret.owner_name);
  const part = PART_LABELS[secret.part];
  return part ? `${name} (${part})` : name;
}

function RevealBody({ question, detail }: { question: Question; detail: RevealDetail }) {
  return (
    <>
      <p className="text-ink">
        <span className="font-semibold">{question.agent_name ?? "An AI agent"}</span> wants to see the plain value of{" "}
        <span className="font-semibold">{nameWithOwner(detail.target_name, detail.owner_name)}</span> in the vault{" "}
        <span className="font-semibold">{question.vault.name}</span>.
      </p>
      <div className="rounded-md border border-card-border bg-well px-3 py-2">
        <p className="text-label text-ink-secondary">Reason it gave</p>
        <p className="text-body text-ink allow-select">{detail.purpose}</p>
      </div>
      <p className="text-body text-ink-secondary">
        Agents can type this secret into its own asset without seeing it. Allow only if the value itself must be shown. The agent waits
        until you answer.
      </p>
    </>
  );
}

function TypeSecretBody({ question, detail }: { question: Question; detail: TypeSecretDetail }) {
  const { destination } = detail;
  const where = destination.kind === "new_connection" ? "a new connection to a server it named" : "a session";
  return (
    <>
      <p className="text-ink">
        <span className="font-semibold">{question.agent_name ?? "An AI agent"}</span> wants to type secrets from the
        vault <span className="font-semibold">{question.vault.name}</span> into {where} they do not belong to.
      </p>
      <div className="space-y-2 rounded-md border border-card-border bg-well px-3 py-2">
        <div>
          <p className="text-label text-ink-secondary">Secrets</p>
          <ul className="text-body text-ink">
            {detail.secrets.map((secret) => (
              <li key={`${secret.target_id}-${secret.part}`}>{secretLabel(secret)}</li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-label text-ink-secondary">Typed into</p>
          <p className="text-body text-ink allow-select">{destination.name}</p>
          {destination.address && destination.address !== destination.name && (
            <p className="text-label break-all text-ink-secondary allow-select">{destination.address}</p>
          )}
        </div>
      </div>
      <p className="text-body text-ink-secondary">
        Secrets are typed without asking only into the asset they belong to. Whoever controls this destination,
        including the agent, could read what is typed there. The agent waits until you answer.
      </p>
    </>
  );
}

function ScheduleCallBody({ question, schedule }: { question: Question; schedule: ScheduleInQuestion }) {
  return (
    <>
      <p className="text-ink">
        <span className="font-semibold">{question.agent_name ?? "An external agent"}</span> wants to{" "}
        {scheduleQuestionTitle(schedule).replace(/^./, (c) => c.toLowerCase()).replace(/\?$/, ".")}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border border-card-border bg-well px-3 py-2 text-label">
        <ScheduleRows schedule={schedule} />
      </dl>
      <p className="text-body text-ink-secondary">This action always asks, in every approval mode. The agent waits until you answer.</p>
    </>
  );
}

function ToolCallBody({ question, detail }: { question: Question; detail: ToolCallDetail }) {
  if (detail.schedule) return <ScheduleCallBody question={question} schedule={detail.schedule} />;
  return (
    <>
      <p className="text-ink">
        <span className="font-semibold">{question.agent_name ?? "An external agent"}</span> wants to use{" "}
        <code className="font-mono">{detail.tool}</code>
        {detail.target && (
          <>
            {" "}on <span className="font-semibold">{detail.target}</span>
          </>
        )}{" "}
        in the vault <span className="font-semibold">{question.vault.name}</span>.
      </p>
      {detail.summary && (
        <div className="rounded-md border border-card-border bg-well px-3 py-2">
          <p className="text-label text-ink-secondary">What it would do</p>
          <ActionText summary={detail.summary} cut={detail.summary_cut} className="text-body text-ink" />
        </div>
      )}
      <p className="text-body text-ink-secondary">
        {question.kind === "always_ask"
          ? "This action always asks, in every approval mode."
          : "The external agent approval mode asks before this action. You can change the mode in Settings, under AI."}{" "}
        The agent waits until you answer.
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
