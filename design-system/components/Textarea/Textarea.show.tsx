import type { ReactNode } from "react";
import { Labeled, Row, forced, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { FormField } from "../FormField/FormField";
import { IconButton } from "../IconButton/IconButton";
import { cx } from "../shared/cx";
import { Tabs } from "../Tabs/Tabs";
import { TextInput } from "../TextInput/TextInput";
import { Textarea } from "./Textarea";

const LONG = [
  "Restart nginx after a certificate change.",
  "The shop needs a minute to warm up before orders go through.",
  "Call the office before touching the database, and never during the month end run.",
  "The backup runs at 2:00. Check the log in /var/log/backup when it fails.",
  "Ask before a reboot.",
  "The old server stays on until March.",
].join("\n");

function States() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 gap-5">
      <Labeled label="Empty">
        <Textarea aria-label="Empty" placeholder="What should the next person know?" />
      </Labeled>
      <Labeled label="Filled">
        <Textarea aria-label="Filled" defaultValue={"Restart nginx after a change.\nAllow a minute to warm up."} />
      </Labeled>
      <Labeled label="Focus">
        <Textarea aria-label="Focus" defaultValue="Restart nginx after a certificate change." {...forced("focus")} />
      </Labeled>
      <Labeled label="Invalid">
        <Textarea aria-label="Invalid" invalid defaultValue="ssh-ed25519" />
      </Labeled>
      <Labeled label="Invalid, while it is being fixed">
        <Textarea aria-label="Invalid with focus" invalid defaultValue="ssh-ed25519" {...forced("focus")} />
      </Labeled>
      <Labeled label="Disabled">
        <Textarea aria-label="Disabled" disabled defaultValue="Only an admin can change these notes." />
      </Labeled>
    </div>
  );
}

function LongText() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 items-start gap-5">
      <Labeled label="More lines than fit">
        <Textarea aria-label="Notes" rows={4} defaultValue={LONG} />
      </Labeled>
      <Labeled label="A key, in the code font">
        <Textarea
          aria-label="Public key"
          rows={4}
          mono
          defaultValue="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ3yE1r0n0VfQ2xwQ8u1cQyN8mZb7kq9s4d5f6g7h8 deploy@web-01"
        />
      </Labeled>
    </div>
  );
}

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ3yE1r0n0VfQ2xwQ8u1cQyN8mZb7kq9s4d5f6g7h8 deploy@web-01";

function WithButtons() {
  const copy = <IconButton key="copy" size="sm" icon="copy" label="Copy" />;
  const show = <IconButton key="show" size="sm" icon="eye" label="Show" />;
  const make = <IconButton key="make" size="sm" icon="key" label="Make a key" />;
  return (
    <div className="grid w-full max-w-content grid-cols-2 items-start gap-5">
      <Labeled label="One">
        <Textarea aria-label="Public key to copy" mono defaultValue={KEY} trailing={copy} />
      </Labeled>
      <Labeled label="Two">
        <Textarea aria-label="Private key" mono placeholder="Paste a private key" trailing={[make, show]} />
      </Labeled>
      <Labeled label="Three, and more lines than fit">
        <Textarea aria-label="Three buttons" mono rows={4} resizable={false} defaultValue={`${KEY}\n${KEY}\n${KEY}`} trailing={[make, show, copy]} />
      </Labeled>
      <Labeled label="Under a TextInput with two">
        <TextInput aria-label="Fingerprint" mono defaultValue="SHA256:4mX0v1c8s0fV7yq" trailing={[show, copy]} />
        <Textarea aria-label="Focus with buttons" mono defaultValue={KEY} trailing={[show, copy]} {...forced("focus")} />
      </Labeled>
    </div>
  );
}

function UnderAField() {
  return (
    <div className="flex w-[400px] flex-col gap-4">
      <FormField label="Name" required>
        <TextInput placeholder="Nightly disk check" />
      </FormField>
      <FormField label="Instructions" required description="Sent to the agent as the first message of each run.">
        <Textarea rows={4} placeholder="Check the disk space on web-01" />
      </FormField>
    </div>
  );
}

/** The box as a screen draws it, with the focus on its edge. */
function MessageBox({ children, focused = false }: { children: ReactNode; focused?: boolean }) {
  return (
    <div className={cx("rounded-lg border bg-sheet shadow-raised focus-within:border-focus forced-colors:focus-within:outline-2", focused ? "border-focus" : "border-sheet-line")}>
      {children}
      <Row className="gap-1 pr-2 pb-2 pl-1">
        <Button variant="ghost" size="sm" iconEnd="chevronDown">Ask for changes</Button>
        <IconButton icon="arrowUp" label="Send" tone="primary" className="ml-auto" />
      </Row>
    </div>
  );
}

function NotesBox({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-md border border-edge bg-input focus-within:border-focus forced-colors:focus-within:outline-2">
      <div className="border-b border-hairline">
        <Tabs idBase="notes-box" items={[{ value: "write", label: "Write" }, { value: "preview", label: "Preview" }]} value="write" onChange={() => {}} />
      </div>
      {children}
    </div>
  );
}

function Bare() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 items-start gap-5">
      <Labeled label="Empty">
        <MessageBox>
          <Textarea bare rows={2} aria-label="Message" placeholder="Message Claude" />
        </MessageBox>
      </Labeled>
      <Labeled label="Focus, on the box">
        <MessageBox focused>
          <Textarea bare rows={2} aria-label="Message with focus" defaultValue="The shop feels slow today. Can you find out why? Start on web-01." />
        </MessageBox>
      </Labeled>
      <Labeled label="Disabled">
        <MessageBox>
          <Textarea bare rows={2} disabled aria-label="Message, chat ended" placeholder="This chat has ended. Start a new chat to go on." />
        </MessageBox>
      </Labeled>
      <Labeled label="Resizable, with its grip">
        <NotesBox>
          <Textarea bare resizable mono rows={4} aria-label="Notes with a grip" defaultValue={"## Restart\nsystemctl restart nginx"} />
        </NotesBox>
      </Labeled>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "Several lines of text a person types: notes, a public key.",
  examples: [
    { title: "States", on: ["sheet", "overlay"], render: States },
    { title: "Long text and keys", render: LongText },
    { title: "With small buttons", note: "At the top right, where a TextInput has them. The words keep clear of them.", on: ["sheet", "overlay"], render: WithButtons },
    { title: "Bare, in a box with its controls", note: "The box around it draws the edge and the focus.", render: Bare },
    { title: "Under a one line field", note: "Both start their words at the same place.", on: "overlay", render: UnderAField },
  ],
};

export default show;
