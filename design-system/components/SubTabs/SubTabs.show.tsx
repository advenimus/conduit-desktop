import { useState } from "react";
import { Force, Matrix, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { StatusDot } from "../StatusDot/StatusDot";
import { SubTab, SubTabList } from "./SubTabs";

const STATES = ["Rest", "Hover", "Pressed", "Focus"] as const;
const FORCE = { Rest: [], Hover: ["hover"], Pressed: ["active"], Focus: ["focus"] } as const;
type State = (typeof STATES)[number];
const KINDS = ["Plain", "Plain, chosen", "Closable", "Closable, chosen", "Close button"] as const;
type Kind = (typeof KINDS)[number];

function State({ kind, state }: { kind: Kind; state: State }) {
  const selected = kind.endsWith("chosen");
  const closable = !kind.startsWith("Plain");
  // A closable tab takes hover on its box, and press and the keyboard on the buttons inside it.
  const inside = closable && (state === "Focus" || state === "Pressed");
  const on = kind === "Close button" ? "button:last-child" : inside ? "button" : "[role=tab]";
  return (
    <Force states={FORCE[state]} on={on}>
      <SubTabList label={`${kind} ${state}`}>
        <SubTab
          selected={selected}
          onSelect={() => {}}
          icon="terminal"
          label="web-01"
          {...(closable && { onClose: () => {}, closeLabel: "Close web-01" })}
        />
      </SubTabList>
    </Force>
  );
}

function States() {
  return (
    <Matrix rows={KINDS} columns={STATES}>
      {(kind, state) => <State kind={kind} state={state} />}
    </Matrix>
  );
}

function Sessions() {
  const [shown, setShown] = useState("chat");
  const [open, setOpen] = useState<readonly string[]>(["web-01", "db-01"]);
  const close = (name: string) => {
    setOpen((prev) => prev.filter((other) => other !== name));
    if (shown === name) setShown("chat");
  };
  return (
    <div className="flex w-full max-w-content items-end gap-0.5 border-b border-hairline px-2 pt-1.5">
      <SubTabList label="Sessions of this chat" className="flex-1">
        <SubTab selected={shown === "chat"} onSelect={() => setShown("chat")} icon="message" label="Chat" />
        {open.map((name) => (
          <SubTab
            key={name}
            selected={shown === name}
            onSelect={() => setShown(name)}
            icon="terminal"
            label={name}
            after={<StatusDot state={name === "web-01" ? "connected" : "connecting"} />}
            onClose={() => close(name)}
            closeLabel={`Close ${name}`}
          />
        ))}
      </SubTabList>
      <IconButton size="sm" icon="externalLink" label="Pop out to its own tab" className="mb-1.25 shrink-0" />
    </div>
  );
}

function Articles() {
  const [shown, setShown] = useState("restart");
  const names = [
    ["restart", "Restarting the shop after a failed deploy"],
    ["backups", "Where the database backups go"],
    ["certs", "Renewing certificates"],
  ] as const;
  return (
    <div className="w-full max-w-160">
      <SubTabList label="Open articles" className="border-b border-hairline px-2 pt-1.5">
        <SubTab selected={shown === "home"} onSelect={() => setShown("home")} label="web-01" />
        {names.map(([id, name]) => (
          <SubTab
            key={id}
            selected={shown === id}
            onSelect={() => setShown(id)}
            icon="notes"
            label={name}
            title={name}
            after={id === "backups" && <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-label="Unsaved changes" />}
            onClose={() => {}}
            closeLabel={`Close ${name}`}
          />
        ))}
      </SubTabList>
    </div>
  );
}

const PAGES = ["Status", "Web servers", "Database", "Backups", "Storage on the file server", "Users", "Certificates", "Audit log", "Reports", "Settings"] as const;

function Pages() {
  const [shown, setShown] = useState<string>("Users");
  const [loaded, setLoaded] = useState(true);
  return (
    <div className="flex w-full max-w-160 flex-col items-start gap-3">
      <div className="flex w-full items-end gap-0.5 border-b border-hairline px-2 pt-1.5">
        <SubTabList label="Pages of this session">
          {PAGES.map((name) => (
            <SubTab
              key={name}
              shrinks
              selected={shown === name}
              onSelect={() => setShown(name)}
              icon="globe"
              label={loaded ? name : "web-01"}
              title={name}
              onClose={() => {}}
              closeLabel={`Close ${name}`}
            />
          ))}
        </SubTabList>
        <IconButton size="sm" icon="plus" label="New tab" className="mb-1.25 shrink-0" />
      </div>
      <Button size="sm" onClick={() => setLoaded(!loaded)}>
        {loaded ? "Back to addresses" : "Load the titles"}
      </Button>
    </div>
  );
}

function Dragged() {
  return (
    <SubTabList label="Sessions being moved">
      <SubTab selected onSelect={() => {}} icon="message" label="Chat" />
      <SubTab selected={false} dropBefore onSelect={() => {}} icon="terminal" label="web-01" onClose={() => {}} closeLabel="Close web-01" />
      <SubTab selected={false} dragging onSelect={() => {}} icon="terminal" label="db-01" onClose={() => {}} closeLabel="Close db-01" />
    </SubTabList>
  );
}

const show: Show = {
  group: "Navigation",
  summary: "The things open inside one page: a chat's sessions, a vault's articles.",
  examples: [
    { title: "States", render: States },
    { title: "A chat's sessions", render: Sessions },
    { title: "Open articles", note: "Long names are cut off. The screen's own rule stays whole under a row that fades.", render: Articles },
    { title: "Pages of a web session", note: "They shrink before the row scrolls. Cut on both sides: each cut edge fades, and the wheel scrolls the row. The chosen tab stays in view while titles load, unless you scrolled it away.", render: Pages },
    { title: "Moving a tab", note: "db-01 is dragged and would land before web-01.", render: Dragged },
  ],
};

export default show;
