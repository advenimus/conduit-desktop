import { useState } from "react";
import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { EntryChip } from "../EntryChip/EntryChip";
import { ListRow } from "../ListRow/ListRow";
import { TextInput } from "../TextInput/TextInput";
import { Callout, type CalloutTone } from "./Callout";

const TONES: readonly CalloutTone[] = ["neutral", "info", "success", "warning", "danger"];
const WORDS: Readonly<Record<CalloutTone, string>> = {
  neutral: "Nothing is shared yet",
  info: "Chats run on your own Claude plan",
  success: "Every computer has the newest version",
  warning: "This password is older than 180 days",
  danger: "That password did not work",
};
const SAYS: Readonly<Record<CalloutTone, string>> = {
  neutral: "Invite a person to open this vault with you.",
  info: "Conduit never sees your sign-in.",
  success: "Changes reached all 3 computers.",
  warning: "Change it on the server, then save it here.",
  danger: "Check the caps lock key and try again.",
};

function Kinds() {
  return (
    <Column className="max-w-96">
      {TONES.map((tone) => (
        <Callout key={tone} tone={tone} title={WORDS[tone]} actions={tone === "warning" ? <Button size="sm">Change it</Button> : undefined}>
          {SAYS[tone]}
        </Callout>
      ))}
    </Column>
  );
}

function Small() {
  return (
    <Column className="max-w-96">
      {TONES.map((tone) => (
        <Callout key={tone} tone={tone} size="sm">
          {SAYS[tone]}
        </Callout>
      ))}
      <Callout size="sm" icon={null} title="Try Pro free for 30 days" onDismiss={() => {}} actions={<Button size="sm" variant="primary">Start the trial</Button>} />
      <Callout size="sm" tone="warning" onDismiss={() => {}}>
        Scheduled chats can't be saved because this computer's secure storage is not available. New ones are kept until Conduit quits.
      </Callout>
      <Labeled label="As wide as the vault sidebar" className="w-66">
        <Callout
          size="sm"
          tone="warning"
          actions={
            <>
              <Button size="sm" variant="primary">Turn sync back on</Button>
              <Button size="sm">Export them</Button>
            </>
          }
        >
          Changes to 'Personal' exist only on this device.
        </Callout>
      </Labeled>
    </Column>
  );
}

function Long() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Long words and a long path" className="w-80">
        <Callout tone="danger" title="The connection to server-in-the-old-warehouse-building.acme.example failed">
          Could not read /Users/deploy/Library/Application-Support/conduit/keys/id_ed25519_acme_production.
        </Callout>
      </Labeled>
      <Labeled label="Actions that need two lines" className="w-64">
        <Callout
          tone="warning"
          title="Items already exist"
          actions={
            <>
              <Button size="sm" variant="primary">Overwrite</Button>
              <Button size="sm">Keep both</Button>
              <Button size="sm">Skip them</Button>
            </>
          }
        >
          12 entries in the file match entries in this vault.
        </Callout>
      </Labeled>
    </Row>
  );
}

function InAForm() {
  return (
    <Column className="max-w-96">
      <TextInput type="password" defaultValue="correct-horse" aria-label="Master password" />
      <Callout tone="danger">That password did not work.</Callout>
      <Callout tone="warning" title="Kept only until Conduit quits">
        This computer's secure storage is not available.
      </Callout>
    </Column>
  );
}

function Plain() {
  return (
    <Column className="max-w-96">
      <Callout plain tone="warning" size="sm" actions={<Button variant="link" size="sm">See plans</Button>}>
        Scheduled chats run on Pro and Team.
      </Callout>
      <Callout plain tone="danger" size="sm">
        The last upload was refused.
      </Callout>
      <Callout plain tone="info" size="sm" onDismiss={() => {}}>
        Backups are saved to your own folder.
      </Callout>
    </Column>
  );
}

function Wide() {
  const [open, setOpen] = useState(true);
  return (
    <Column className="gap-2">
      <Callout wide tone="danger" title="Local backup failed" actions={<Button size="sm">Open Backup settings</Button>}>
        The folder on the network drive is not there any more.
      </Callout>
      <Callout wide tone="warning" title="2 changes to review" actions={<Button size="sm">Review</Button>}>
        Another device changed the same thing. Pick which to keep.
      </Callout>
      <Callout
        wide
        tone="warning"
        title="2 passwords older than 180 days"
        actions={<Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide entries" : "Show entries"}</Button>}
        details={
          open && (
            <>
              <ListRow leading={<EntryChip type="credential" size="sm" />} meta="1 year old" onClick={() => {}}>Domain Admin</ListRow>
              <ListRow leading={<EntryChip type="ssh" size="sm" />} meta="8 months old" onClick={() => {}}>web-01</ListRow>
            </>
          )
        }
      >
        Change old passwords to keep your accounts safe.
      </Callout>
      <Labeled label="In a narrow pane" className="mt-3 w-80">
        <Callout wide tone="warning" title="No local backup in 10 days" actions={<Button size="sm">Open Backup settings</Button>}>
          Last backup 1w ago.
        </Callout>
      </Labeled>
    </Column>
  );
}

const show: Show = {
  group: "Status",
  summary: "Explains something about the section it sits in.",
  examples: [
    { title: "Kinds", on: ["sheet", "overlay"], render: Kinds },
    { title: "Small", note: "In side panes and narrow dialogs.", on: ["sheet", "canvas"], render: Small },
    { title: "Long words and many actions", render: Long },
    { title: "In a dialog's form", on: "overlay", render: InAForm },
    { title: "As wide as a page", note: "For the top of a page. The actions stand on the right, and a list can open under the words.", render: Wide },
    { title: "On one line", note: "For a notice inside a list or a form.", on: ["sheet", "canvas"], render: Plain },
  ],
};

export default show;
