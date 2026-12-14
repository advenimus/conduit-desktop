import type { ReactNode } from "react";
import type { ActivityRecord } from "../../types/agentActivity";
import { formatDateTime } from "../../lib/format";
import { Button, IconButton } from "../ui";
import { Outcome } from "./ActivityTimeline";
import ProviderName from "../ai/ProviderName";
import { KINDS, actionLabel, durationLabel, agentLabel, answeredByLabel, approvalLabel, askedReason, chatLabel, whereLabel } from "./activityLabels";

interface DetailProps {
  readonly record: ActivityRecord;
  readonly onClose: () => void;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenAsset: (entryId: string) => void;
  readonly onShowChat: (chatId: string) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 py-1">
      <dt className="text-label text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-label text-ink">{children}</dd>
    </div>
  );
}

/** One action in full: what it did, where, who asked and who answered. */
export function ActivityDetail({ record, onClose, onOpenChat, onOpenAsset, onShowChat }: DetailProps) {
  const chat = chatLabel(record);
  const reason = askedReason(record);
  const answered = answeredByLabel(record.answered_by);
  const entryId = record.asset?.id ?? null;
  return (
    <aside data-cv-activity-detail="" aria-label="Action details" className="flex min-h-0 flex-col border-l border-divider bg-editor">
      <div className="flex items-start gap-2 border-b border-divider px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-ink">{actionLabel(record.tool)}</h3>
          <div className="text-label">
            <Outcome record={record} />
          </div>
        </div>
        <IconButton icon="close" label="Close details" size="sm" onClick={onClose} />
      </div>

      <dl className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        <Field label="When">
          <span className="tabular-nums">{formatDateTime(record.at)}</span>
        </Field>
        <Field label="Agent">{agentLabel(record)}</Field>
        {chat && <Field label="Chat">{chat}</Field>}
        {record.provider && <Field label="Provider"><ProviderName provider={record.provider} /></Field>}
        <Field label="Where">{whereLabel(record)}</Field>
        {record.summary && (
          <Field label="What it sent">
            <span className="whitespace-pre-wrap font-mono text-meta">{record.summary}</span>
          </Field>
        )}
        <Field label="Tool">
          <span className="font-mono text-meta">{record.tool}</span>
        </Field>
        <Field label="Kind">{record.kinds.map((k) => KINDS[k]).join(", ")}</Field>
        <Field label="Approval">{approvalLabel(record.approval)}</Field>
        {reason && <Field label="Why it asked">{reason}</Field>}
        {answered && <Field label="Answered by">{answered}</Field>}
        {record.error_code && (
          <Field label="Error">
            <span className="font-mono text-meta">{record.error_code}</span>
          </Field>
        )}
        <Field label="Took">
          <span className="tabular-nums">{durationLabel(record.duration_ms)}</span>
        </Field>
      </dl>

      {(record.chat_id || entryId) && (
        <div className="flex flex-wrap gap-2 border-t border-divider px-4 py-3">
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
