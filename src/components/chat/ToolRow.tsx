import { IconSlot, cx } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";
import QuestionForm, { titleOf } from "./QuestionForm";
import AnswerLines from "./AnswerLines";
import { toolDisplayName } from "../../lib/toolName";
import { toolErrorLine } from "../../lib/toolErrorLine";
import { toolSummary } from "../../lib/toolSummary";
import type { AgentBlock } from "../../lib/chatEvents";

type ToolBlock = Extract<AgentBlock, { kind: "tool" }>;

const TOOL_ICONS = { running: "loader", done: "circleCheck", error: "circleX", cut_off: "playerStop" } as const;
const TOOL_TONES = { running: "text-ink-faint", done: "text-success", error: "text-danger", cut_off: "text-warning" } as const;

/** The call's row opened into the question it waits on: the title, what it would do, and the answers. */
function AskingRow({ question }: { question: Question }) {
  const always = question.kind === "always_ask";
  return (
    <div
      role="group"
      aria-label={always ? "Approval request, always asks" : "Approval request"}
      data-cv-chat-tool="asking"
      data-cv-chat-question={question.request_id}
      className="flex flex-col rounded border border-warning-border bg-well text-label"
    >
      <div className="flex items-start gap-1.5 px-2 py-1.5">
        <IconSlot icon="chevronDown" size={12} className="mt-0.5 text-ink-faint" />
        <IconSlot icon={question.detail.type === "reveal" ? "eye" : "hand"} size={16} className={cx("shrink-0", always ? "text-danger" : "text-warning")} />
        <span className="min-w-0 flex-1 font-semibold text-ink">{titleOf(question)}</span>
        <span className="shrink-0 text-meta text-ink-faint">Waiting for your OK</span>
      </div>
      <div className="flex flex-col gap-2.5 px-3 pb-3 pl-7 text-body">
        <QuestionForm question={question} />
      </div>
    </div>
  );
}

/** One tool call: folded, with who answered its question when one was asked; open into the question while it waits. */
export default function ToolRow({ block, question }: { block: ToolBlock; question?: Question }) {
  if (question) return <AskingRow question={question} />;
  const refused = block.refused === true;
  const failure = block.status === "error" && !refused ? toolErrorLine(block.output) : "";
  const name = toolDisplayName(block.name);
  const summary = toolSummary(block.input);
  return (
    <details data-cv-chat-tool={block.status} className="group rounded border border-card-border bg-well text-label">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 text-ink-secondary hover:text-ink">
        <IconSlot icon="chevronRight" size={12} className="self-start mt-0.5 text-ink-faint transition-transform group-open:rotate-90" />
        <IconSlot icon="tool" size={12} className="self-start mt-0.5 text-ink-faint" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span data-cv-chat-tool-label="" title={summary ?? undefined} className={cx("min-w-0 truncate font-mono group-open:whitespace-pre-wrap", failure !== "" && "shrink-0 max-w-[40%]")}>
              {summary ?? name}
            </span>
            {failure !== "" && <span data-cv-chat-tool-failure="" className="min-w-0 flex-1 truncate text-danger group-open:whitespace-pre-wrap">{failure}</span>}
          </span>
          {summary !== null && <span data-cv-chat-tool-name="" className="truncate text-meta text-ink-faint">{name}</span>}
          {block.answer && <AnswerLines answer={block.answer} />}
        </span>
        {refused ? (
          <span className="shrink-0 self-start text-ink-faint">Did not run</span>
        ) : (
          block.status === "cut_off" && <span className="shrink-0 self-start text-ink-faint">Did not finish</span>
        )}
        <IconSlot
          icon={refused ? "ban" : TOOL_ICONS[block.status]}
          size={12}
          className={cx("self-start mt-0.5", refused ? "text-ink-faint" : TOOL_TONES[block.status], block.status === "running" && !refused && "animate-spin")}
        />
      </summary>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere border-t border-card-border px-2 py-1.5 font-mono text-meta text-ink-muted">
        {block.output ?? JSON.stringify(block.input, null, 2)}
      </pre>
    </details>
  );
}
