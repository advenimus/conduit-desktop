import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from "@conduit/design-system";
import { useChatStore, type RewindPlan } from "../../stores/chatStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { toolActionText } from "./toolActions";
import { markRewindTipSeen } from "./RewindTip";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function actionText(action: RewindPlan["staysDone"][number]): string {
  const text = toolActionText(action.tool, action.target);
  const said = action.summary ? `${text}: ${action.summary}` : text;
  return action.outcome === "running" || action.outcome === "cut_off" ? `${said} (may not have finished)` : said;
}

function names(list: readonly string[]): string {
  return list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** The agent's actions after the message, which a rewind leaves done; nothing when it changed nothing. */
function StaysDone({ plan }: { plan: RewindPlan }) {
  if (plan.staysDone.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-meta text-ink-muted">
      <p>After this message it:</p>
      <ul data-cv-rewind-stays-done="" className="flex list-disc flex-col gap-1 pl-5 text-ink">
        {plan.staysDone.map((action) => (
          <li key={action.id}>{actionText(action)}</li>
        ))}
      </ul>
      <p className="mt-1.5">To undo these, ask the agent after the rewind, or do it by hand.</p>
    </div>
  );
}

interface Props {
  messageId: string;
  text: string;
  onClose: () => void;
}

/** The confirm step of a rewind: one line on what goes back and what stays done, the actions that stay done, and the sessions that stay open. */
export default function RewindDialog({ messageId, text, onClose }: Props) {
  const rewindPlan = useChatStore((s) => s.rewindPlan);
  const rewind = useChatStore((s) => s.rewind);
  const openSessions = useOpenSessionsStore((s) => s.sessions);
  const [plan, setPlan] = useState<RewindPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closeSessions, setCloseSessions] = useState(false);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    let current = true;
    rewindPlan(messageId).then(
      (p) => current && setPlan(p),
      (err) => current && setError(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, [rewindPlan, messageId]);

  const stillOpen = plan ? openSessions.filter((s) => plan.sessions.includes(s.sessionId)) : [];

  const go = async () => {
    setWorking(true);
    setError(null);
    try {
      await rewind(messageId, closeSessions && stillOpen.length > 0);
      markRewindTipSeen();
      onClose();
    } catch (err) {
      setError(errorText(err));
      setWorking(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title="Rewind to before this message?" width={480} layout="custom">
      <DialogHeader icon="rewind" />
      <DialogBody>
        <blockquote className="line-clamp-3 whitespace-pre-wrap border-l-2 border-line-strong pl-3 text-body text-ink-secondary">{text}</blockquote>
        {plan ? (
          <>
            <p data-cv-rewind-sessions="" className="text-meta text-ink-muted">
              The agent forgets everything after this message; what it did on servers and vaults stays done. The rest is kept as a hidden part you can reopen.
              {stillOpen.length > 0 && <> Sessions stay open: {names(stillOpen.map((s) => s.name))}.</>}
            </p>
            <StaysDone plan={plan} />
          </>
        ) : (
          !error && <Spinner size={12} />
        )}
        {stillOpen.length > 0 && (
          <Checkbox checked={closeSessions} onChange={setCloseSessions}>
            Also close the sessions opened after this point
          </Checkbox>
        )}
        {error && (
          <p role="alert" className="text-meta text-danger">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="rewind" disabled={!plan} loading={working} loadingLabel="Rewinding..." onClick={() => void go()}>
          Rewind
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
