import { Fragment, useEffect, useRef } from "react";
import { IconSlot, Spinner, StatusText, cx } from "@conduit/design-system";
import type { Question } from "../ai/ApprovalQuestionBody";
import ApprovalCard from "./ApprovalCard";
import AnswerLines from "./AnswerLines";
import FoldArrow from "./FoldArrow";
import { FOLDED_BODY, FOLDED_HEAD, RAW_TEXT } from "./foldedRow";
import { useArrival } from "./useArrival";
import { toolDisplayName } from "../../lib/toolName";
import { toolErrorLine } from "../../lib/toolErrorLine";
import { toolSummary } from "../../lib/toolSummary";
import type { AgentBlock } from "../../lib/chatEvents";

type ToolBlock = Extract<AgentBlock, { kind: "tool" }>;

const TOOL_ICONS = { done: "circleCheck", error: "circleX", cut_off: "circleStop" } as const;
const TOOL_TONES = { done: "text-success", error: "text-danger" } as const;

/** The one status at the right of the row: an icon, with a word where the icon alone would not say it. */
function Outcome({ block, refused }: { block: ToolBlock; refused: boolean }) {
  if (refused) return <StatusText icon="ban">Did not run</StatusText>;
  if (block.status === "cut_off") return <StatusText icon={TOOL_ICONS.cut_off}>Did not finish</StatusText>;
  if (block.status === "running") return <Spinner className="shrink-0 text-ink-muted" />;
  return <IconSlot icon={TOOL_ICONS[block.status]} className={cx("shrink-0", TOOL_TONES[block.status])} />;
}

/** The call's own name, what went wrong, and who answered its question: one quiet line that wraps when it must. */
function Facts({ block, name, failure }: { block: ToolBlock; name: string | null; failure: string }) {
  if (name === null && failure === "" && !block.answer) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 text-meta text-ink-muted">
      {name !== null && <span data-cv-chat-tool-name="" title={name} className="max-w-full truncate font-mono">{name}</span>}
      {failure !== "" && (
        <span data-cv-chat-tool-failure="" title={failure} className="min-w-0 grow basis-40 truncate text-danger group-open:whitespace-pre-wrap">
          {failure}
        </span>
      )}
      {block.answer && <AnswerLines answer={block.answer} />}
    </span>
  );
}

/** Longer than any folded row shows. */
const FOLDED_LETTERS = 300;

/** What a call ran. Folded it is one line, so each line break in it shows as a mark: two commands never read as one. */
function Summary({ text }: { text: string }) {
  const lines = text.slice(0, FOLDED_LETTERS).split("\n");
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <>
              <span aria-hidden="true" className="text-ink-muted before:content-['_↵'] group-open:hidden" />
              {"\n"}
            </>
          )}
          {line}
        </Fragment>
      ))}
      {text.slice(FOLDED_LETTERS)}
    </>
  );
}

function FoldedCall({ block, wasAsked }: { block: ToolBlock; wasAsked: boolean }) {
  const arrival = useArrival(wasAsked);
  const refused = block.refused === true;
  const failure = block.status === "error" && !refused ? toolErrorLine(block.output) : "";
  const name = toolDisplayName(block.name);
  const summary = toolSummary(block.input);
  return (
    <details data-cv-chat-tool={block.status} className={cx("group text-body", arrival.className)} onAnimationEnd={arrival.onAnimationEnd}>
      <summary className={cx(FOLDED_HEAD, "py-1")}>
        <FoldArrow />
        <span className="flex min-w-0 flex-1 flex-col">
          <span data-cv-chat-tool-label="" title={summary ?? undefined} className="truncate font-mono text-meta leading-5 text-ink group-open:py-0.5 group-open:leading-4 group-open:whitespace-pre-wrap">
            {summary === null ? name : <Summary text={summary} />}
          </span>
          <Facts block={block} name={summary === null ? null : name} failure={failure} />
        </span>
        <span className="flex h-5 shrink-0 items-center">
          <Outcome block={block} refused={refused} />
        </span>
      </summary>
      <pre className={cx(FOLDED_BODY, RAW_TEXT, "max-h-48")}>{block.output ?? JSON.stringify(block.input, null, 2)}</pre>
    </details>
  );
}

/** One tool call: a quiet folded row, with who answered its question when one was asked; the waiting question while it waits. */
export default function ToolRow({ block, question }: { block: ToolBlock; question?: Question }) {
  const asking = question !== undefined;
  const wasAsked = useRef(false);
  useEffect(() => {
    wasAsked.current = asking;
  }, [asking]);
  if (question) return <ApprovalCard question={question} data-cv-chat-tool="asking" meta="Waiting for your OK" />;
  return <FoldedCall block={block} wasAsked={wasAsked.current} />;
}
