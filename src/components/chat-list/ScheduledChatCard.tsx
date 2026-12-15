import { useRef, useState } from "react";
import { errorText } from "./chatActions";
import { Button, Disclosure, IconButton, ListRow, Menu, MenuItem, MenuSeparator, Popover, Spinner, StatusText, Switch, cx, type IconSource, type StatusTone } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";
import { modelParts } from "../chat/chatModelMenu";
import { toast } from "../common/Toast";
import { nextRunLabel, runTimeLabel, timingLabel, waitingLabel } from "../../lib/scheduleLabels";
import { runResultLabel, type RunResult, type ScheduledRun } from "../../lib/scheduledRuns";
import { useScheduledChatsStore, type ScheduledChat } from "../../stores/scheduledChatsStore";

/** Runs listed before "Show all"; most schedules are checked for their last few runs. */
const RUNS_SHOWN = 5;

const RESULT_TONES: Record<RunResult, StatusTone> = {
  needs_you: "warning",
  running: "neutral",
  paused: "neutral",
  failed: "danger",
  done: "neutral",
};

const RESULT_ICONS: Record<Exclude<RunResult, "running">, IconSource> = {
  needs_you: "alertCircle",
  paused: "pauseCircle",
  failed: "circleX",
  done: "circleCheck",
};

export const stateOf = (chat: ScheduledChat, now: number) => (chat.waiting ? waitingLabel(chat.waiting) : nextRunLabel(chat.nextRunAt, now));

/** How a run went, as the row's one state: a live spinner while it works, else an icon and a word. */
function RunResultText({ result }: { result: RunResult }) {
  if (result === "running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-meta text-ink-muted">
        <Spinner />
        {runResultLabel(result)}
      </span>
    );
  }
  return <StatusText tone={RESULT_TONES[result]} icon={RESULT_ICONS[result]}>{runResultLabel(result)}</StatusText>;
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

function RunHistory({ chat, runs, now, openChatId, openRun }: {
  chat: ScheduledChat;
  runs: readonly ScheduledRun[];
  now: number;
  openChatId: string | null;
  openRun: (chatId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? runs : runs.slice(0, RUNS_SHOWN);
  return (
    <div role="group" aria-label={`Runs of ${chat.name}`} data-cv-scheduled-history="" className="flex flex-col">
      {shown.map((run) => (
        <div key={run.chatId} data-cv-scheduled-run={run.chatId} data-cv-scheduled-run-result={run.result}>
          <ListRow
            selected={run.chatId === openChatId}
            meta={<RunResultText result={run.result} />}
            onClick={() => openRun(run.chatId)}
            title={`Open the run from ${runTimeLabel(run.startedAt, now).toLowerCase()}`}
          >
            <span className="tabular-nums">{runTimeLabel(run.startedAt, now)}</span>
            {run.ranLate && <span className="ml-2 text-meta text-ink-muted" title="Started late, for a run time it missed">Ran late</span>}
          </ListRow>
        </div>
      ))}
      {!all && runs.length > RUNS_SHOWN && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(true)}>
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

/** The last run on the Runs row: how it went and when. */
function LastRun({ run, now }: { run: ScheduledRun; now: number }) {
  return (
    <span data-cv-scheduled-last-run={run.result} className="flex min-w-0 items-center gap-2">
      <RunResultText result={run.result} />
      <span className="truncate tabular-nums">{runTimeLabel(run.startedAt, now)}</span>
    </span>
  );
}

/**
 * One scheduled chat: its name with Run now, More and its switch; when it runs and on what; its next
 * run or what it waits for; then its runs, folded under one row that shows the last one.
 */
export default function ScheduledChatCard({ chat, runs, now, expanded, onToggle, openChatId, openRun, runNow, edit, remove }: ScheduledChatCardProps) {
  const setOn = (on: boolean) =>
    void useScheduledChatsStore
      .getState()
      .setPaused(chat.id, !on)
      .catch((err) => toast.error(`Could not ${on ? "resume" : "pause"} the scheduled chat`, errorText(err)));
  const state = stateOf(chat, now);
  const runsOn = modelParts(chat.provider, chat.model, chat.effort);

  return (
    <div
      data-cv-scheduled-chat={chat.id}
      data-cv-scheduled-paused={chat.paused ? "" : undefined}
      data-cv-scheduled-expanded={expanded ? "" : undefined}
      className="group/row px-2 py-2"
    >
      <div className="flex h-7 min-w-0 items-center gap-2">
        <span className="flex size-4 shrink-0 items-center justify-center text-ink-muted">
          <EngineLogo type={PROVIDER_ENGINES[chat.provider]} size={13} />
        </span>
        <span data-cv-scheduled-name="" title={chat.name} className={cx("min-w-0 flex-1 truncate text-body", chat.paused ? "text-ink-muted" : "text-ink")}>
          {chat.name}
        </span>
        <IconButton size="sm" icon="playerPlay" label="Run now" onClick={() => runNow(chat)} />
        <span className="flex opacity-0 transition-opacity duration-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
          <RowMenu chat={chat} onEdit={() => edit(chat)} onDelete={() => remove(chat)} />
        </span>
        <Switch checked={!chat.paused} onChange={setOn} label={`Run ${chat.name} on schedule`} title={chat.paused ? "Paused" : "On"} />
      </div>
      <div data-cv-scheduled-summary="" className="flex min-w-0 flex-col pl-6 text-meta text-ink-muted">
        <span className="truncate">
          {timingLabel(chat.timing)}
          {" · "}
          <span data-cv-scheduled-model="">
            {runsOn.model}
            {runsOn.effort && ` · ${runsOn.effort}`}
          </span>
        </span>
        <span data-cv-scheduled-state="" className={cx("truncate", chat.waiting && "text-warning")}>{state}</span>
      </div>
      {runs.length === 0 ? (
        <p className="pl-6 text-meta text-ink-muted">No runs yet</p>
      ) : (
        <Disclosure
          label="Runs"
          meta={<LastRun run={runs[0]} now={now} />}
          open={expanded}
          onOpenChange={onToggle}
          className="mt-1 ml-5"
        >
          <RunHistory chat={chat} runs={runs} now={now} openChatId={openChatId} openRun={openRun} />
        </Disclosure>
      )}
    </div>
  );
}
