import { useEffect, useState } from "react";
import { forced, Labeled, Matrix, Row, type Show, type StateProps } from "../../catalogue/show";
import { Spinner } from "../Spinner/Spinner";
import { IconButton, type IconButtonProps } from "./IconButton";

const STATES: Readonly<Record<string, StateProps<IconButtonProps>>> = {
  Rest: {},
  Hover: forced("hover"),
  Pressed: forced("hover", "active"),
  "Turned on": { pressed: true },
  Focus: forced("focus"),
  Disabled: { disabled: true, disabledReason: "View-only access" },
};

const KINDS: Readonly<Record<string, IconButtonProps>> = {
  "md, 28px": { icon: "settings", label: "Settings" },
  "sm, 24px": { icon: "ellipsis", label: "More", size: "sm" },
  danger: { icon: "trash", label: "Delete", tone: "danger" },
  success: { icon: "check", label: "Copy host", tone: "success" },
  favorite: { icon: "starFilled", label: "Remove from favorites", tone: "favorite" },
  primary: { icon: "arrowUp", label: "Send", tone: "primary" },
  secondary: { icon: "playerStopFilled", label: "Stop", tone: "secondary" },
};

/** The filled ones are never switches, and neither is a moment. */
const NEVER_ON: readonly string[] = ["primary", "secondary", "success"];

function States() {
  return (
    <Matrix rows={Object.keys(KINDS)} columns={Object.keys(STATES)}>
      {(kind, state) =>
        NEVER_ON.includes(kind) && state === "Turned on" ? null : <IconButton {...KINDS[kind]} {...STATES[state]} />
      }
    </Matrix>
  );
}

function PaneHeader() {
  return (
    <Row className="w-72 gap-1">
      <span className="mr-auto text-body font-semibold">Vaults</span>
      <IconButton icon="star" label="Show favorites only" />
      <IconButton icon="plus" label="New entry" />
      <IconButton icon="folderPlus" label="New folder" />
      <IconButton icon="folderOpen" label="Open or create a vault" />
      <IconButton icon="chevronRight" label="Hide vaults" />
    </Row>
  );
}

function DialogTitle() {
  return (
    <Row className="w-80 justify-between">
      <span className="text-dialog font-semibold">Password history</span>
      <IconButton icon="close" label="Close" />
    </Row>
  );
}

function VaultTray() {
  return (
    <Row className="w-72 gap-0.5">
      <span className="mr-auto text-body font-medium">Acme Infrastructure</span>
      <IconButton size="sm" icon="settings" label="Members and access: Acme Infrastructure" />
      <IconButton size="sm" icon="ellipsis" label="More actions: Acme Infrastructure" />
      <IconButton size="sm" icon="lock" label="Lock Acme Infrastructure" />
    </Row>
  );
}

function SelectedRows() {
  return (
    <div className="flex w-72 flex-col gap-1">
      {[
        { name: "web-01", state: {} },
        { name: "db-01", state: forced("hover") },
        { name: "redis-cache", state: forced("focus") },
      ].map(({ name, state }) => (
        <div key={name} data-selected="" className="flex h-row items-center gap-0.5 rounded-md bg-selected pr-1 pl-2.5 text-body">
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <IconButton size="sm" icon="key" label="Copy password" {...state} />
          <IconButton size="sm" icon="infoCircle" label="View info" />
        </div>
      ))}
    </div>
  );
}

function BesideValues() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="Beside a value">
        <Row className="gap-1">
          <span className="text-body tabular-nums">10.0.10.11</span>
          <IconButton size="sm" icon="copy" label="Copy host" />
        </Row>
      </Labeled>
      <Labeled label="A secret, hidden and shown">
        <Row className="gap-0.5">
          <IconButton size="sm" icon="history" label="Password history" />
          <IconButton size="sm" icon="eye" label="Show password" />
          <IconButton size="sm" icon="eyeOff" label="Hide password" />
        </Row>
      </Labeled>
    </Row>
  );
}

const COPIED_MS = 1500;

function JustCopied() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Row className="items-start gap-10">
      <Labeled label="Before">
        <IconButton size="sm" icon="copy" label="Copy host" />
      </Labeled>
      <Labeled label="Just copied">
        <IconButton size="sm" icon="check" label="Copy host" tone="success" />
      </Labeled>
      <Labeled label="Try it">
        <Row className="gap-1">
          <span className="text-body tabular-nums">10.0.10.11</span>
          <IconButton size="sm" icon={copied ? "check" : "copy"} label="Copy host" tone={copied ? "success" : "default"} onClick={() => setCopied(true)} />
        </Row>
      </Labeled>
    </Row>
  );
}

function Favorite() {
  const [on, setOn] = useState(true);
  return (
    <Row className="gap-0.5">
      <IconButton icon={on ? "starFilled" : "star"} label={on ? "Remove from favorites" : "Add to favorites"} tone={on ? "favorite" : "default"} onClick={() => setOn((v) => !v)} />
      <IconButton icon="pencil" label="Edit entry" />
      <IconButton icon="externalLink" label="Open in external app" />
    </Row>
  );
}

function SendAndStop() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="Ready to send">
        <IconButton icon="arrowUp" label="Send" tone="primary" />
      </Labeled>
      <Labeled label="A reply is coming">
        <IconButton icon="playerStopFilled" label="Stop" tone="secondary" />
      </Labeled>
    </Row>
  );
}

function AroundColor() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="Autofill at work">
        <span className="text-link">
          <IconButton icon={() => <Spinner />} label="Autofill" tone="inherit" disabled aria-busy="true" />
        </span>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Actions",
  summary: "A drawing that does something. Its label is the tooltip and the name a screen reader says.",
  examples: [
    { title: "Kinds and states", on: ["sheet", "canvas"], render: States },
    { title: "In a pane's header", on: "canvas", render: PaneHeader },
    { title: "Beside a dialog's title", on: "overlay", render: DialogTitle },
    { title: "In a vault's header", note: "Small, on the tray.", on: "tray", render: VaultTray },
    {
      title: "On a selected row",
      note: "Rest, pointed at and focused. The fill under the pointer is see-through, so it still shows.",
      render: SelectedRows,
    },
    { title: "Beside a value", on: ["sheet", "overlay"], render: BesideValues },
    { title: "It worked", note: "A green check for a moment, then the button is itself again.", on: ["sheet", "overlay"], render: JustCopied },
    { title: "A favorite", note: "The star fills and takes the favorite's color. The name says what a click does.", on: ["sheet", "canvas"], render: Favorite },
    { title: "One takes the other's place", note: "In the message box: the same size, and only Send is filled.", render: SendAndStop },
    { title: "Takes the color around it", note: "For a state that brings its own color. A button at work is disabled and keeps its color.", render: AroundColor },
  ],
};

export default show;
