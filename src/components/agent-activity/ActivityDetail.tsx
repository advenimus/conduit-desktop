import type { Ref } from "react";
import type { ActivityRecord } from "../../types/agentActivity";
import { formatDateTime } from "../../lib/format";
import { Button, CodeBlock, Fact, FactList, IconButton } from "@conduit/design-system";
import { Outcome } from "./ActivityTimeline";
import ProviderName from "../ai/ProviderName";
import { KINDS, actionLabel, durationLabel, agentLabel, answeredByLabel, approvalLabel, askedReason, chatLabel, whereLabel } from "./activityLabels";

interface DetailProps {
  readonly ref?: Ref<HTMLElement>;
  readonly record: ActivityRecord;
  readonly onClose: () => void;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenAsset: (entryId: string) => void;
  readonly onShowChat: (chatId: string) => void;
}

/** One action in full: what it did, where, who asked and who answered. */
export function ActivityDetail({ ref, record, onClose, onOpenChat, onOpenAsset, onShowChat }: DetailProps) {
  const chat = chatLabel(record);
  const reason = askedReason(record);
  const answered = answeredByLabel(record.answered_by);
  const entryId = record.asset?.id ?? null;
  return (
    // A narrow pane has no room beside the list, so the action lies over it. In a short one the page scrolls, and it stays in view.
    <aside
      ref={ref}
      tabIndex={-1}
      data-cv-activity-detail=""
      aria-label="Action details"
      className="flex min-h-0 flex-col border-l border-t border-hairline bg-sheet outline-none @max-3xl:z-1 @max-3xl:col-start-1 @max-3xl:row-start-1 @max-3xl:border-l-0 [@container_(max-height:34rem)]:sticky [@container_(max-height:34rem)]:-top-px [@container_(max-height:34rem)]:h-[100cqh] [@container_(max-height:34rem)]:self-start"
    >
      <div className="flex items-start gap-2 border-b border-hairline py-3 pl-4 pr-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-heading font-semibold text-ink wrap-break-word">{actionLabel(record.tool)}</h3>
          <div className="mt-1">
            <Outcome record={record} />
          </div>
        </div>
        <IconButton icon="close" label="Close details" size="sm" onClick={onClose} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-4 pl-4 pr-2 [scrollbar-gutter:stable]">
        <FactList>
          <Fact label="When">
            <span className="tabular-nums">{formatDateTime(record.at)}</span>
          </Fact>
          <Fact label="Agent">{agentLabel(record)}</Fact>
          {chat && <Fact label="Chat">{chat}</Fact>}
          {record.provider && (
            <Fact label="Provider">
              <ProviderName provider={record.provider} />
            </Fact>
          )}
          <Fact label="Where">{whereLabel(record)}</Fact>
          {record.summary && (
            <Fact label="What it sent">
              <CodeBlock wrap className="my-1">{record.summary}</CodeBlock>
            </Fact>
          )}
          <Fact label="Tool" mono>
            {record.tool}
          </Fact>
          <Fact label="Kind">{record.kinds.map((k) => KINDS[k]).join(", ")}</Fact>
          <Fact label="Approval">{approvalLabel(record.approval)}</Fact>
          {reason && <Fact label="Why it asked">{reason}</Fact>}
          {answered && <Fact label="Answered by">{answered}</Fact>}
          {record.error_code && (
            <Fact label="Error" mono>
              {record.error_code}
            </Fact>
          )}
          <Fact label="Took">
            <span className="tabular-nums">{durationLabel(record.duration_ms)}</span>
          </Fact>
        </FactList>
      </div>

      {(record.chat_id || entryId) && (
        <div className="flex flex-wrap gap-2 border-t border-hairline px-4 py-3">
          {record.chat_id && record.chat_title && (
            <Button size="sm" icon="message" onClick={() => onOpenChat(record.chat_id as string)}>
              Open chat
            </Button>
          )}
          {entryId && (
            <Button size="sm" onClick={() => onOpenAsset(entryId)}>
              Open asset
            </Button>
          )}
          {record.chat_id && (
            <Button size="sm" variant="ghost" onClick={() => onShowChat(record.chat_id as string)}>
              This chat's activity
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}
