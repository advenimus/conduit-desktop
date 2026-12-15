import { useId, useRef, useState } from "react";
import { errorText } from "./chatActions";
import { Button, IconButton, IconSlot, ListRow, Menu, MenuItem, MenuSeparator, Popover, Spinner, Switch, cx } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";
import { modelParts } from "../chat/chatModelMenu";
import { toast } from "../common/Toast";
import { nextRunLabel, runTimeLabel, timingLabel, waitingLabel } from "../../lib/scheduleLabels";
import { runResultLabel, type RunResult, type ScheduledRun } from "../../lib/scheduledRuns";
import { useScheduledChatsStore, type ScheduledChat } from "../../stores/scheduledChatsStore";

/** Runs listed before "Show all"; most schedules are checked for their last few runs. */
const RUNS_SHOWN = 5;

const RESULT_TONES: Record<RunResult, string> = {
  needs_you: "text-warning",
  running: "text-ink-secondary",
  paused: "text-ink-muted",
  failed: "text-danger",
  done: "text-ink-muted",
};

export const stateOf = (chat: ScheduledChat, now: number) => (chat.waiting ? waitingLabel(chat.waiting) : nextRunLabel(chat.nextRunAt, now));

function ResultIcon({ result }: { result: RunResult }) {
  if (result === "running") return <Spinner size={12} className="text-ink-muted" />;
  if (result === "failed") return <IconSlot icon="circleX" size={12} className="text-danger" />;
  if (result === "needs_you") return <IconSlot icon="alertCircle" size={12} className="text-warning" />;
  if (result === "paused") return <IconSlot icon="pauseCircle" size={12} className="text-ink-muted" />;
  return <IconSlot icon="circleCheck" size={12} className="text-success" />;
}

function LastRun({ run, now }: { run: ScheduledRun | undefined; now: number }) {
  if (!run) return <span className="truncate text-meta text-ink-muted">No runs yet</span>;
  return (
    <span data-cv-scheduled-last-run={run.result} className="flex min-w-0 items-center gap-1 text-meta">
      <ResultIcon result={run.result} />
      <span className={cx("shrink-0", RESULT_TONES[run.result])}>{runResultLabel(run.result)}</span>
      <span className="truncate text-ink-muted">{runTimeLabel(run.startedAt, now)}</span>
    </span>
  );
}

function RowMenu({ chat, onEdit, onDelete }: { chat: ScheduledChat; onEdit: () => void; onDelete: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton ref={anchor} size="sm" icon="ellipsis" label="More" onClick={() => setOpen(true)} />
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-end" padding={false}>
        <Menu aria-label={`${chat.name} actions`} onClose={() => setOpen(false)}>
          <MenuItem icon="pencil" onSelect={onEdit}>Change</MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={onDelete}>Delete</MenuItem>
        </Menu>
      </Popover>
    </>
  );
}

function RunHistory({ id, chat, runs, now, openChatId, openRun }: {
  id: string;
  chat: ScheduledChat;
  runs: readonly ScheduledRun[];
  now: number;
  openChatId: string | null;
  openRun: (chatId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? runs : runs.slice(0, RUNS_SHOWN);
  return (
    <div id={id} role="group" aria-label={`Runs of ${chat.name}`} data-cv-scheduled-history="" className="mb-1.5 ml-[15px] border-l border-divider pl-1">
      {runs.length === 0 && <p className="px-2 py-1 text-meta text-ink-muted">No runs yet. Each run shows up here and in your chat list.</p>}
      {shown.map((run) => (
        <div key={run.chatId} data-cv-scheduled-run={run.chatId} data-cv-scheduled-run-result={run.result}>
          <ListRow
            selected={run.chatId === openChatId}
            leading={<ResultIcon result={run.result} />}
            meta={<span className={RESULT_TONES[run.result]}>{runResultLabel(run.result)}</span>}
            onClick={() => openRun(run.chatId)}
            title={`Open the run from ${runTimeLabel(run.startedAt, now).toLowerCase()}`}
          >
            <span className="tabular-nums">{runTimeLabel(run.startedAt, now)}</span>
            {run.ranLate && <span className="ml-1.5 text-meta text-ink-muted" title="This run started late, once, for the run time it missed.">Ran late</span>}
          </ListRow>
        </div>
      ))}
      {!all && runs.length > RUNS_SHOWN && (
        <Button variant="ghost" size="sm" className="ml-1" onClick={() => setAll(true)}>
          Show all {runs.length} runs
        </Button>
      )}
    </div>
  );
}

export interface ScheduledChatCardProps {
  chat: ScheduledChat;
  runs: readonly ScheduledRun[];
  now: number;
  expanded: boolean;
  onToggle: () => void;
  openChatId: string | null;
  openRun: (chatId: string) => void;
  runNow: (chat: ScheduledChat) => void;
  edit: (chat: ScheduledChat) => void;
  remove: (chat: ScheduledChat) => void;
}

/** One scheduled chat: when it runs, its next run, on or off, and its last run; expanded, every run, each opening its chat. */
export default function ScheduledChatCard({ chat, runs, now, expanded, onToggle, openChatId, openRun, runNow, edit, remove }: ScheduledChatCardProps) {
  const historyId = useId();
  const setOn = (on: boolean) =>
    void useScheduledChatsStore
      .getState()
      .setPaused(chat.id, !on)
      .catch((err) => toast.error(`Could not ${on ? "resume" : "pause"} the scheduled chat`, errorText(err)));
  const state = stateOf(chat, now);
  const runsOn = modelParts(chat.provider, chat.model, chat.effort);

  return (
    <div data-cv-scheduled-chat={chat.id} data-cv-scheduled-paused={chat.paused ? "" : undefined} data-cv-scheduled-expanded={expanded ? "" : undefined}>
      <div className="group/row relative rounded hover:bg-hover">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={expanded ? historyId : undefined}
          onClick={onToggle}
          title={`${chat.name}. ${timingLabel(chat.timing)}. ${state}`}
          className="flex w-full min-w-0 items-start gap-1 rounded py-1.5 pr-2 pl-1 text-left"
        >
          <IconSlot icon={expanded ? "chevronDown" : "chevronRight"} size={12} className="mt-[3px] shrink-0 text-ink-muted" />
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="flex min-w-0 items-center gap-1.5 pr-14">
              <EngineLogo type={PROVIDER_ENGINES[chat.provider]} size={13} />
              <span data-cv-scheduled-name="" className={cx("truncate text-body", chat.paused ? "text-ink-muted" : "text-ink")}>{chat.name}</span>
            </span>
            <span className="truncate text-meta text-ink-muted">{timingLabel(chat.timing)}</span>
            <span data-cv-scheduled-model="" className="truncate text-meta text-ink-muted">
              {runsOn.model}
              {runsOn.effort && ` · ${runsOn.effort}`}
            </span>
            <span className={cx("truncate text-meta", chat.waiting ? "text-warning" : "text-ink-muted")}>{state}</span>
            <LastRun run={runs[0]} now={now} />
          </span>
        </button>
        <div className="absolute top-1 right-1.5 flex items-center gap-1">
          <IconButton size="sm" icon="playerPlay" label="Run now" onClick={() => runNow(chat)} />
          <span className="flex items-center rounded bg-sidebar opacity-0 transition-opacity duration-100 group-focus-within/row:opacity-100 group-hover/row:bg-[image:linear-gradient(var(--c-hover),var(--c-hover))] group-hover/row:opacity-100">
            <RowMenu chat={chat} onEdit={() => edit(chat)} onDelete={() => remove(chat)} />
          </span>
          <Switch checked={!chat.paused} onChange={setOn} label={`Run ${chat.name} on schedule`} title={chat.paused ? "Paused. Turn on to run on schedule." : "On. Turn off to pause."} />
        </div>
      </div>
      {expanded && <RunHistory id={historyId} chat={chat} runs={runs} now={now} openChatId={openChatId} openRun={openRun} />}
    </div>
  );
}
