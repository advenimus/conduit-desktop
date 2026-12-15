import { IconSlot, StatusText, cx } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";
import ApprovalCard from "./ApprovalCard";
import AnswerLines from "./AnswerLines";
import { toolDisplayName } from "../../lib/toolName";
import { toolErrorLine } from "../../lib/toolErrorLine";
import { toolSummary } from "../../lib/toolSummary";
import type { AgentBlock } from "../../lib/chatEvents";

type ToolBlock = Extract<AgentBlock, { kind: "tool" }>;

const TOOL_ICONS = { running: "loader", done: "circleCheck", error: "circleX", cut_off: "playerStop" } as const;
const TOOL_TONES = { running: "text-ink-muted", done: "text-success", error: "text-danger" } as const;

/** The one status at the right of the row: an icon, with a word where the icon alone would not say it. */
function Outcome({ block, refused }: { block: ToolBlock; refused: boolean }) {
  if (refused) return <StatusText icon="ban" className="mt-0.5">Did not run</StatusText>;
  if (block.status === "cut_off") return <StatusText icon={TOOL_ICONS.cut_off} className="mt-0.5">Did not finish</StatusText>;
  return <IconSlot icon={TOOL_ICONS[block.status]} className={cx("mt-0.5 shrink-0", TOOL_TONES[block.status], block.status === "running" && "animate-spin")} />;
}

/** One tool call: a quiet folded row, with who answered its question when one was asked; the waiting question while it waits. */
export default function ToolRow({ block, question }: { block: ToolBlock; question?: Question }) {
  if (question) {
    return <ApprovalCard question={question} data-cv-chat-tool="asking" aside={<span className="shrink-0 text-meta leading-5 text-ink-muted">Waiting for your OK</span>} />;
  }
  const refused = block.refused === true;
  const failure = block.status === "error" && !refused ? toolErrorLine(block.output) : "";
  const name = toolDisplayName(block.name);
  const summary = toolSummary(block.input);
  return (
    <details data-cv-chat-tool={block.status} className="group text-body">
      <summary className="flex min-h-7 cursor-pointer list-none items-start gap-2 rounded-md px-1 py-1 text-ink-secondary transition-[background-color] duration-100 hover:bg-hover">
        <IconSlot icon="chevronRight" size={12} className="mt-1 shrink-0 text-ink-muted transition-transform duration-100 group-open:rotate-90" />
        <IconSlot icon="tool" className="mt-0.5 shrink-0 text-ink-muted" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-h-5 min-w-0 items-baseline gap-2">
            <span data-cv-chat-tool-label="" title={summary ?? undefined} className={cx("min-w-0 truncate font-mono text-meta leading-5 text-ink group-open:whitespace-pre-wrap", failure !== "" && "max-w-[40%] shrink-0")}>
              {summary ?? name}
            </span>
            {failure !== "" && <span data-cv-chat-tool-failure="" className="min-w-0 flex-1 truncate text-meta text-danger group-open:whitespace-pre-wrap">{failure}</span>}
          </span>
          {summary !== null && <span data-cv-chat-tool-name="" className="truncate font-mono text-meta text-ink-muted">{name}</span>}
          {block.answer && <AnswerLines answer={block.answer} />}
        </span>
        <Outcome block={block} refused={refused} />
      </summary>
      <pre className="mt-1 ml-6 max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-code p-3 font-mono text-meta text-ink-secondary">
        {block.output ?? JSON.stringify(block.input, null, 2)}
      </pre>
    </details>
  );
}
