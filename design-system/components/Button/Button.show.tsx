import { forced, Labeled, Matrix, Row, type Show, type StateProps } from "../../catalogue/show";
import { Kbd } from "../Kbd/Kbd";
import { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./Button";

const KINDS: Readonly<Record<string, { variant: ButtonVariant; words: string; busy: string }>> = {
  primary: { variant: "primary", words: "Open session", busy: "Opening..." },
  secondary: { variant: "secondary", words: "Test connection", busy: "Testing..." },
  ghost: { variant: "ghost", words: "Customize", busy: "Loading..." },
  danger: { variant: "danger", words: "Delete entry", busy: "Deleting..." },
  "ghost-danger": { variant: "ghost-danger", words: "Remove device", busy: "Removing..." },
  link: { variant: "link", words: "See plans", busy: "Opening..." },
};

const STATES: Readonly<Record<string, StateProps<ButtonProps>>> = {
  Rest: {},
  Hover: forced("hover"),
  Pressed: forced("hover", "active"),
  Focus: forced("focus"),
  Disabled: { disabled: true },
  Busy: { loading: true },
};

const SIZES: Readonly<Record<string, ButtonSize>> = { "sm, 26px": "sm", "md, 32px": "md", "lg, 36px": "lg" };

function States() {
  return (
    <Matrix rows={Object.keys(KINDS)} columns={Object.keys(STATES)}>
      {(kind, state) => {
        const { variant, words, busy } = KINDS[kind];
        return (
          <Button variant={variant} loadingLabel={busy} {...STATES[state]}>
            {words}
          </Button>
        );
      }}
    </Matrix>
  );
}

function Sizes() {
  return (
    <Matrix rows={Object.keys(SIZES)} columns={["Words", "Icon and words", "Words and icon", "Both", "Icon only", "Primary"]}>
      {(row, column) => {
        const size = SIZES[row];
        switch (column) {
          case "Words":
            return <Button size={size}>Show entries</Button>;
          case "Icon and words":
            return <Button size={size} icon="plus">New entry</Button>;
          case "Words and icon":
            return <Button size={size} iconEnd="chevronDown">All open vaults</Button>;
          case "Both":
            return <Button size={size} icon="clock" iconEnd="chevronDown">Every day</Button>;
          case "Icon only":
            return <Button size={size} icon="ellipsis" aria-label="More" />;
          case "Primary":
            return <Button size={size} variant="primary" icon="terminal">Open session</Button>;
        }
      }}
    </Matrix>
  );
}

function Together() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="A dialog's footer">
        <Row className="gap-2">
          <Button>Cancel</Button>
          <Button variant="primary">Save</Button>
        </Row>
      </Labeled>
      <Labeled label="Before something is lost">
        <Row className="gap-2">
          <Button>Cancel</Button>
          <Button variant="danger">Delete</Button>
        </Row>
      </Labeled>
      <Labeled label="An approval">
        <Row className="gap-2">
          <Button size="sm" variant="primary">Allow once</Button>
          <Button size="sm">This asset</Button>
          <Button size="sm">Deny</Button>
        </Row>
      </Labeled>
    </Row>
  );
}

function QuietWords() {
  return (
    <span className="flex gap-1.5">
      <span className="text-ink-muted">Can reach</span>
      All open vaults
    </span>
  );
}

function QuietAndOn() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="Its menu is closed, and open">
        <Row className="gap-1">
          <Button variant="ghost" size="sm" iconEnd="chevronDown" aria-haspopup="menu" aria-expanded={false}>Ask for changes</Button>
          <Button variant="ghost" size="sm" iconEnd="chevronDown" aria-haspopup="menu" aria-expanded>Ask for changes</Button>
        </Row>
      </Labeled>
      <Labeled label="With quiet words inside">
        <Row className="gap-1">
          <Button variant="ghost" size="sm" iconEnd="chevronDown" aria-haspopup="dialog" aria-expanded={false}><QuietWords /></Button>
          <Button variant="ghost" size="sm" iconEnd="chevronDown" aria-haspopup="dialog" aria-expanded><QuietWords /></Button>
        </Row>
      </Labeled>
      <Labeled label="Switched off, and on">
        <Row className="gap-1">
          <Button variant="ghost" size="sm" icon="eyeOff" aria-pressed={false}>Don't use memory</Button>
          <Button variant="ghost" size="sm" icon="eyeOff" aria-pressed>Don't use memory</Button>
        </Row>
      </Labeled>
      <Labeled label="Unfolds more of the page">
        <Row>
          <Button variant="ghost" size="sm" aria-expanded>Show fewer</Button>
        </Row>
      </Labeled>
    </Row>
  );
}

function Width() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="Full width, in a side pane" className="w-60">
        <Button fullWidth icon="compose">New chat</Button>
        <Button fullWidth size="lg" variant="primary">Sign in</Button>
      </Labeled>
      <Labeled label="Long words keep one line">
        <Button icon="keyboard">Take over this session from the chat that is driving it</Button>
      </Labeled>
    </Row>
  );
}

function Bar({ size }: { size: ButtonSize }) {
  const words = "Start a chat about web-01";
  return (
    <div className="@container flex items-center gap-2 rounded-md border border-hairline px-2 py-1.5">
      <span className="min-w-0 flex-1 truncate text-body text-ink">web-01</span>
      <Button size={size} icon="message" iconWhenNarrow className="shrink-0" aria-label={words} title={words}>
        {words}
      </Button>
      <Button size={size}>Hand back</Button>
    </div>
  );
}

function InABar() {
  return (
    <div className="flex w-full flex-col gap-4">
      {(["sm", "md", "lg"] as const).map((size) => (
        <div key={size} className="flex flex-wrap items-start gap-5">
          <Labeled label={`${size}, with room`} className="w-150">
            <Bar size={size} />
          </Labeled>
          <Labeled label="Narrow" className="w-72">
            <Bar size={size} />
          </Labeled>
        </div>
      ))}
    </div>
  );
}

function ShortPlace() {
  const words = "Start a chat about reporting-db-01.branch-office.acme.example";
  return (
    <Row className="items-start gap-10">
      <Labeled label="Words cut" className="w-72">
        <div className="flex">
          <Button truncate icon="message">{words}</Button>
        </div>
      </Labeled>
      <Labeled label="Both drawings stay" className="w-72">
        <div className="flex">
          <Button truncate icon="message" iconEnd="chevronDown">{words}</Button>
        </div>
      </Labeled>
      <Labeled label="The key hint stays" className="w-72">
        <div className="flex">
          <Button truncate variant="primary">
            {words}
            <Kbd onFilled>⌘⇧K</Kbd>
          </Button>
        </div>
      </Labeled>
      <Labeled label="With room, nothing is cut">
        <div className="flex">
          <Button truncate icon="message">Start a chat about web-01</Button>
        </div>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Actions",
  summary: "Starts something. One filled button in a view at most: the thing most people came to do.",
  examples: [
    { title: "Kinds and states", render: States },
    { title: "Sizes", note: "Small in rows, cards and banners. Large only on sign-in and first run.", render: Sizes },
    { title: "Next to each other", note: "8px apart. The main action is on the right in a dialog and first in a card.", render: Together },
    { title: "Quiet, and on", note: "A quiet button is filled while its menu is open or while it is switched on.", on: ["sheet", "canvas", "overlay"], render: QuietAndOn },
    { title: "Width", render: Width },
    { title: "Where its place is short", note: "With truncate the words end in dots. Point at them to read them whole.", render: ShortPlace },
    { title: "In a bar that gets narrow", note: "iconWhenNarrow: under 576px the words go and the icon stays, in a square.", render: InABar },
    {
      title: "Where it sits",
      on: ["canvas", "sheet", "overlay"],
      render: () => (
        <Row>
          <Button variant="primary">Connect</Button>
          <Button>Cancel</Button>
          <Button variant="ghost">Skip</Button>
        </Row>
      ),
    },
  ],
};

export default show;
