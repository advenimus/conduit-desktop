import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from "../ui";
import { useChatStore, type RewindPlan } from "../../stores/chatStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { toolActionText } from "./toolActions";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function actionText(action: RewindPlan["staysDone"][number]): string {
  const text = toolActionText(action.tool, action.target);
  const said = action.summary ? `${text}: ${action.summary}` : text;
  return action.outcome === "running" || action.outcome === "cut_off" ? `${said} (may not have finished)` : said;
}

function names(list: readonly string[]): string {
  return list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

function StaysDone({ plan }: { plan: RewindPlan }) {
  if (plan.staysDone.length === 0) {
    return <p className="text-label text-ink-muted">After this point the agent changed nothing on servers or in vaults.</p>;
  }
  return (
    <>
      <p className="text-label text-ink-muted">Rewind does not undo anything the agent did on servers or in vaults. After this point it:</p>
      <ul data-cv-rewind-stays-done="" className="flex flex-col gap-1 rounded border border-card-border bg-well px-3 py-2 text-label text-ink">
        {plan.staysDone.map((action) => (
          <li key={action.id}>{actionText(action)}</li>
        ))}
      </ul>
      <p className="text-label text-ink-muted">If you want these gone, ask the agent to reverse them after the rewind, or do it by hand.</p>
    </>
  );
}

interface Props {
  messageId: string;
  text: string;
  onClose: () => void;
}

/** The confirm step of a rewind: what goes back, what stays done, and the sessions that stay open. */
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
      onClose();
    } catch (err) {
      setError(errorText(err));
      setWorking(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title="Rewind to before this message?" width={480} layout="custom">
      <DialogHeader icon="restore" />
      <DialogBody className="flex flex-col gap-3 pb-4">
        <blockquote className="line-clamp-3 whitespace-pre-wrap border-l-2 border-divider pl-3 text-body text-ink-secondary">{text}</blockquote>
        <section className="flex flex-col gap-1">
          <h3 className="text-label font-semibold text-ink">What goes back</h3>
          <p className="text-label text-ink-muted">
            The conversation. The agent forgets everything after this point, and your message returns to the box so you can change it.
          </p>
        </section>
        <section className="flex flex-col gap-1.5">
          <h3 className="text-label font-semibold text-ink">What stays done</h3>
          {plan ? <StaysDone plan={plan} /> : !error && <Spinner size={12} />}
        </section>
        {plan && (
          <p data-cv-rewind-sessions="" className="text-label text-ink-muted">
            {stillOpen.length > 0 && <>Sessions stay open: {names(stillOpen.map((s) => s.name))}. </>}
            The part you rewind past is kept as a hidden part of this chat, and you can reopen it.
          </p>
        )}
        {stillOpen.length > 0 && (
          <Checkbox checked={closeSessions} onChange={setCloseSessions}>
            Also close the sessions opened after this point
          </Checkbox>
        )}
        {error && (
          <p role="alert" className="text-label text-danger">
            {error}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="restore" disabled={!plan} loading={working} loadingLabel="Rewinding..." onClick={() => void go()}>
          Rewind
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
