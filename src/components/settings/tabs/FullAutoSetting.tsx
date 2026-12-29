import { useState } from "react";
import { errorText } from "../../../lib/errorText";
import { useSettingsStore } from "../../../stores/settingsStore";
import { toast } from "../../common/Toast";
import { Button, Callout, Checkbox, Dialog, SettingsRow, Switch } from "@conduit/design-system";

const FULL_AUTO = "Allow Full auto";

const WHAT_TO_KNOW = [
  "Risky commands, such as deleting files or restarting a server, still ask every time. So does showing a password or deleting an entry.",
  "Conduit finds risky commands by reading their text. It cannot see inside a script file or a program's own code, and an agent that hides a command on purpose can get past it.",
  "The agent in a terminal chat also has a shell of its own. That shell follows that agent's own permission settings, not Conduit's.",
] as const;

function warn(note: { title: string; message: string } | null): void {
  if (note) toast.warning(note.title, { message: note.message, persistent: true });
}

function AllowFullAutoDialog({ onClose }: { onClose: () => void }) {
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!understood || busy) return;
    setBusy(true);
    setError(null);
    try {
      warn(await useSettingsStore.getState().allowFullAuto(true));
      onClose();
    } catch (err) {
      setError(errorText(err, "Couldn't allow Full auto. Try again."));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title="Allow Full auto?"
      width={520}
      layer="stacked"
      closeOnEscape
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      data-cv-full-auto-dialog=""
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!understood || busy} loading={busy} loadingLabel="Allowing...">
            {FULL_AUTO}
          </Button>
        </>
      }
    >
      <p>In Full auto, agents change things on your servers without asking you first. You pick it for a chat, and new chats then start in it until you pick another mode.</p>
      <Callout tone="warning" title="What to know">
        <ul className="list-disc pl-4">
          {WHAT_TO_KNOW.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Callout>
      <Checkbox checked={understood} onChange={setUnderstood} disabled={busy}>
        I understand that agents can change things without asking me
      </Checkbox>
      <p className="text-meta text-ink-muted">You can lock it again here at any time.</p>
      {error && <Callout tone="danger">{error}</Callout>}
    </Dialog>
  );
}

/** The lock on Full auto. It acts at once, through a request of its own, so Save and Cancel in Settings never change it. */
export default function FullAutoSetting() {
  const allowed = useSettingsStore((s) => s.fullAutoAllowed);
  const [asking, setAsking] = useState(false);

  const lock = async () => {
    try {
      warn(await useSettingsStore.getState().allowFullAuto(false));
    } catch (err) {
      console.error("[settings] could not save the Full auto setting", err);
      toast.error("Couldn't save the Full auto setting", errorText(err, "Try again."));
    }
  };

  return (
    <SettingsRow
      title={FULL_AUTO}
      description="Lets you set chats and agents to act without asking, also called bypass permissions. Risky commands still ask."
      toggle={<Switch label={FULL_AUTO} data-cv-full-auto-setting="" checked={allowed} onChange={(on) => (on ? setAsking(true) : void lock())} />}
    >
      {asking && <AllowFullAutoDialog onClose={() => setAsking(false)} />}
    </SettingsRow>
  );
}
