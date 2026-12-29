import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import type { SemanticIconName } from "../../icons";
import type { StatusTone } from "../StatusDot/StatusDot";
import { Tag } from "../Tag/Tag";
import { InlineNote } from "./InlineNote";

const TONES: readonly StatusTone[] = ["neutral", "info", "success", "warning", "danger"];
const DRAWINGS: Readonly<Record<StatusTone, SemanticIconName>> = {
  neutral: "bookmark",
  info: "infoCircle",
  success: "shieldCheck",
  warning: "alertTriangle",
  danger: "alertCircle",
};
const SAYS: Readonly<Record<StatusTone, string>> = {
  neutral: "Saved a memory about the backup schedule",
  info: "Rewind from More on any of your messages",
  success: "You allowed it here",
  warning: "Full auto: the agent acts without asking",
  danger: "The agent stopped: the host did not answer",
};

function Notes() {
  return (
    <Column className="max-w-96 gap-1">
      {TONES.map((tone) => (
        <InlineNote key={tone} icon={DRAWINGS[tone]} tone={tone}>
          {SAYS[tone]}
        </InlineNote>
      ))}
      <InlineNote icon="bookmark" emphasis="strong">
        Keep memories about you in a small personal vault?
      </InlineNote>
      <InlineNote>No drawing at all</InlineNote>
    </Column>
  );
}

function Actions() {
  return (
    <Column className="max-w-96 gap-1">
      <InlineNote icon="bookmark" action={<Button variant="link" size="sm">Review</Button>}>
        Saved a memory
      </InlineNote>
      <InlineNote icon="infoCircle" action={<IconButton size="sm" icon="close" label="Close tip" />}>
        Rewind from More on any of your messages
      </InlineNote>
      <InlineNote icon="clock" size="sm" tone="warning">
        Pro trial: 3 days left
      </InlineNote>
      <InlineNote icon="bookmark" size="sm">
        3 memories loaded
      </InlineNote>
    </Column>
  );
}

function Long() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Long words wrap" className="w-56">
        <InlineNote icon="alertTriangle" tone="warning">
          Signing in by IP can take 6 seconds. Add a hostname to skip the wait.
        </InlineNote>
      </Labeled>
      <Labeled label="The action stays on the first line" className="w-64">
        <InlineNote icon="infoCircle" action={<IconButton size="sm" icon="close" label="Close tip" />}>
          Rewind from More on any of your messages
        </InlineNote>
      </Labeled>
    </Row>
  );
}

const NARROW = "w-67";

function LittleRoom() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Too little room for both" className={NARROW}>
        <InlineNote
          icon="bookmark"
          action={
            <>
              <Tag tone="warning">Waiting for review</Tag>
              <Button size="sm" variant="ghost" icon="check">
                Keep
              </Button>
              <Button size="sm" variant="ghost" icon="undo" className="-mr-2">
                Undo
              </Button>
            </>
          }
        >
          Memory saved in Acme production
        </InlineNote>
        <InlineNote
          icon="rewind"
          action={
            <Button size="sm" variant="ghost" icon="eye" className="-mx-2">
              Show hidden part
            </Button>
          }
        >
          Rewound at 10:17. 1 message is hidden.
        </InlineNote>
        <InlineNote
          size="sm"
          icon="history"
          action={
            <Button size="sm" icon="arrowsExchange">
              Switch back to this version
            </Button>
          }
        >
          Hidden part, from before the switch. Read only.
        </InlineNote>
      </Labeled>
      <Labeled label="Short words keep it beside them" className={NARROW}>
        <InlineNote
          icon="bookmark"
          action={
            <Button size="sm" variant="ghost" icon="undo" className="-mr-2">
              Undo
            </Button>
          }
        >
          Memories tidied
        </InlineNote>
      </Labeled>
      <Labeled label="Words at the end wrap" className={NARROW}>
        <InlineNote icon="shieldCheck" tone="success" action={<span className="text-meta">Allowed on iPhone 17 Pro with Face ID, Touch ID or the passcode</span>}>
          <span className="block truncate text-ink-secondary">Allowed once: Run a command on web-01</span>
        </InlineNote>
      </Labeled>
    </Row>
  );
}

function AtTheFootOfTheSidebar() {
  return (
    <div className="w-72 px-3">
      <InlineNote size="sm" icon="users" action={<IconButton size="sm" icon="close" label="Dismiss" />}>
        <Button size="sm" variant="ghost" title="Share credentials with your team" className="-ml-1">
          Create team vault
        </Button>
      </InlineNote>
      <InlineNote
        size="sm"
        action={
          <>
            <Button size="sm" variant="ghost">
              Start free trial
            </Button>
            <IconButton size="sm" icon="close" label="Dismiss" />
          </>
        }
      >
        <span className="block contain-inline-size">Pro is free for 30 days</span>
      </InlineNote>
      <InlineNote size="sm" icon="clock" tone="warning">
        <span className="block truncate">Pro trial: 3 days left</span>
      </InlineNote>
    </div>
  );
}

const show: Show = {
  group: "Status",
  summary: "A quiet line about what just happened, between other things.",
  examples: [
    { title: "Tones and weights", on: ["sheet", "canvas"], render: Notes },
    { title: "With an action, and small", on: ["sheet", "canvas"], render: Actions },
    { title: "Long words", render: Long },
    { title: "In a narrow pane", note: "An action that would squeeze the words goes on a line under them.", render: LittleRoom },
    { title: "At the foot of the sidebar", on: "canvas", render: AtTheFootOfTheSidebar },
  ],
};

export default show;
