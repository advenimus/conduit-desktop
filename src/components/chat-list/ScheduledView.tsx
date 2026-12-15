import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorText } from "./chatActions";
import { Button, Callout, EmptyState, IconButton, cx } from "../ui";
import { toast } from "../common/Toast";
import SeePlansLink from "../upgrade/SeePlansLink";
import ScheduledChatCard from "./ScheduledChatCard";
import { scheduledRuns } from "../../lib/scheduledRuns";
import { waitingChatIds } from "../../lib/needsYou";
import { useScheduledChatsStore, type ScheduledChat } from "../../stores/scheduledChatsStore";
import { useChatListUiStore } from "../../stores/chatListUiStore";
import { useChatListStore } from "../../stores/chatListStore";
import { parseRunningHere, selectRunningHere, useChatStore } from "../../stores/chatStore";
import { useNeedsYouStore } from "../../stores/needsYouStore";
import { useAuthStore } from "../../stores/authStore";
import { canAccessFeature } from "../../lib/tier";
import { SCHEDULED_CHATS_FEATURE } from "../../../electron/services/scheduled/scheduled-plan-gate";

/** Unmounts the view if its closing animation never reports an end. */
const EXIT_FALLBACK_MS = 250;

/** Shown while a due run waits on the plan: scheduled chats run on Pro and Team. */
function PlanLine() {
  return (
    <Callout plain tone="warning" size="sm" data-cv-scheduled-plan="" actions={<SeePlansLink />} className="px-3 pt-2">
      Scheduled chats run on Pro and Team. They are kept and run again on those plans.
    </Callout>
  );
}

export interface ScheduledViewProps {
  id: string;
  /** False while it slides back down; it then calls `onExited`. */
  open: boolean;
  onClose: () => void;
  onExited: () => void;
  /** Opens a run's chat in the Chat tab. */
  openRun: (chatId: string) => void;
}

/**
 * The Scheduled view: it rises over the chat list and takes the whole pane body. Each scheduled chat
 * with when it runs, on or off and its last run, and its runs when expanded; New scheduled chat.
 */
export default function ScheduledView({ id, open, onClose, onExited, openRun }: ScheduledViewProps) {
  const items = useScheduledChatsStore((s) => s.items);
  const chats = useChatListStore((s) => s.items);
  const runningHere = parseRunningHere(useChatStore(selectRunningHere));
  const openChatId = useChatStore((s) => s.chatId);
  const waiting = waitingChatIds(useNeedsYouStore((s) => s.questions));
  const openDialog = useChatListUiStore((s) => s.open);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(items.length === 1 ? [items[0].id] : []));
  const panel = useRef<HTMLElement>(null);
  const now = Date.now();
  const runsOnPlan = useAuthStore((s) => canAccessFeature(s.profile, SCHEDULED_CHATS_FEATURE));

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(onExited, EXIT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
    // onExited only unmounts the view; a new identity must not restart the exit.
  }, [open]);

  const toggle = (chatId: string) =>
    setExpanded((was) => {
      const next = new Set(was);
      if (!next.delete(chatId)) next.add(chatId);
      return next;
    });

  const runNow = async (chat: ScheduledChat) => {
    try {
      const chatId = await useScheduledChatsStore.getState().runNow(chat.id);
      setExpanded((was) => new Set([...was, chat.id]));
      openRun(chatId);
    } catch (err) {
      toast.error("Could not run the scheduled chat", errorText(err));
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  const newScheduled = () => openDialog({ kind: "schedule", chat: null });

  return (
    <section
      ref={panel}
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-hidden={open ? undefined : true}
      inert={!open}
      data-cv-scheduled=""
      onKeyDown={onKeyDown}
      onAnimationEnd={(e) => {
        if (!open && e.target === e.currentTarget) onExited();
      }}
      className={cx("absolute inset-0 z-(--c-z-sticky) flex flex-col bg-sidebar outline-none", open ? "animate-rise-in" : "pointer-events-none animate-rise-out")}
    >
      <div className="flex h-7 shrink-0 items-center gap-1 px-2">
        <IconButton icon="chevronLeft" label="Back to chats (Esc)" onClick={onClose} data-cv-scheduled-back="" />
        <h2 id={`${id}-title`} className="min-w-0 flex-1 truncate text-body font-semibold text-ink">
          Scheduled
        </h2>
      </div>
      {items.length > 0 && (
        <div className="shrink-0 px-3 pt-2">
          <Button variant="neutral-strong" icon="plus" fullWidth onClick={newScheduled}>
            New scheduled chat
          </Button>
        </div>
      )}
      {items.some((chat) => chat.waiting?.on === "plan") && <PlanLine />}
      {items.length === 0 ? (
        <EmptyState
          icon="calendar"
          title="No scheduled chats yet"
          description={runsOnPlan ? "Run a chat on a timer, like a nightly check" : "Scheduled chats run on Pro and Team"}
          action={
            <Button variant="neutral-strong" icon="plus" onClick={newScheduled}>
              New scheduled chat
            </Button>
          }
          className="flex-1 justify-center px-6 pb-16"
        />
      ) : (
        <div data-cv-scheduled-list="" className="min-h-0 flex-1 overflow-y-auto px-1 pt-1 pb-2">
          {items.map((chat) => (
            <ScheduledChatCard
              key={chat.id}
              chat={chat}
              runs={scheduledRuns(chats, chat.id, runningHere, waiting)}
              now={now}
              expanded={expanded.has(chat.id)}
              onToggle={() => toggle(chat.id)}
              openChatId={openChatId}
              openRun={openRun}
              runNow={(c) => void runNow(c)}
              edit={(c) => openDialog({ kind: "schedule", chat: c })}
              remove={(c) => openDialog({ kind: "schedule_delete", chat: c })}
            />
          ))}
        </div>
      )}
    </section>
  );
}
