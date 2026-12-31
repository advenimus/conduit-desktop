import { useState, type ReactNode } from "react";
import { cx } from "../shared/cx";
import { SHEET } from "../shared/surfaces";
import { Force, Labeled, Row, type Show } from "../../catalogue/show";
import { FolderIcon, HandIcon, PauseCircleIcon, UsersIcon } from "../../icons";
import { Button } from "../Button/Button";
import { EntryChip, type EntryChipType } from "../EntryChip/EntryChip";
import { IconButton } from "../IconButton/IconButton";
import { ListRow } from "../ListRow/ListRow";
import { SettingsRow } from "../SettingsRow/SettingsRow";
import { StatusDot } from "../StatusDot/StatusDot";
import { Switch } from "../Switch/Switch";
import { Tag } from "../Tag/Tag";
import { TreeRow } from "../TreeRow/TreeRow";
import { Tray, TrayCard, TrayHead, TraySheet } from "./TrayCard";

const noop = () => {};

const RECENT: readonly { name: string; type: EntryChipType; when: string }[] = [
  { name: "web-01", type: "ssh", when: "Now" },
  { name: "DC-01", type: "rdp", when: "52m ago" },
  { name: "Grafana", type: "web", when: "3h ago" },
  { name: "Build Mac", type: "vnc", when: "Yesterday" },
];

function RecentRows({ count = RECENT.length }: { count?: number }) {
  return RECENT.slice(0, count).map(({ name, type, when }) => (
    <ListRow key={name} size="lg" leading={<EntryChip type={type} />} meta={when === "Now" ? <><StatusDot state="connected" />Now</> : when} onClick={noop}>
      {name}
    </ListRow>
  ));
}

const more = <IconButton size="sm" icon="ellipsis" label="More" />;
const lock = <IconButton size="sm" icon="lock" label="Lock" />;

function TreeRows() {
  const rows: readonly [string, EntryChipType, string, boolean][] = [
    ["db-01", "ssh", "10.0.20.4", true],
    ["Grafana", "web", "grafana.acme.example", false],
    ["Domain Admin", "credential", "svc-admin", false],
    ["Runbook", "document", "", false],
  ];
  return (
    <div role="tree" aria-label="Acme Infrastructure entries">
      <TreeRow depth={0} expanded={false} leading={<FolderIcon size={16} className="text-entry-folder" />} meta={3}>
        Staging
      </TreeRow>
      {rows.map(([name, type, address, live]) => (
        <TreeRow key={name} depth={0} leading={<EntryChip size="sm" type={type} live={live} />} meta={address || undefined}>
          {name}
        </TreeRow>
      ))}
    </div>
  );
}

function Kinds() {
  return (
    <div className="grid w-full grid-cols-3 items-start gap-5">
      <TrayCard title="Recently connected">
        <RecentRows />
      </TrayCard>
      <TrayCard title="Acme Infrastructure" description="19 entries, 2 open" actions={lock}>
        <TreeRows />
      </TrayCard>
      <div className="flex min-w-0 flex-col gap-3">
        <TrayCard tone="waiting" title="Run a command?" leading={<HandIcon size={16} className="text-warning" />} meta="Waiting for your OK" inset="text">
          <p className="text-meta text-ink-muted">This chat is in Ask for changes, so changes need your OK.</p>
        </TrayCard>
        <TrayCard title="Client vault" description="Locked" actions={<Button size="sm">Unlock</Button>} />
        <TrayCard title="Old vault" actions={<Button size="sm">Unlock</Button>} />
      </div>
    </div>
  );
}

function Heads() {
  return (
    <div className="grid w-full grid-cols-3 items-start gap-5">
      <TrayCard title="Agent activity" meta="12 today">
        <RecentRows count={1} />
      </TrayCard>
      <TrayCard title="Agent activity" meta="12 today" actions={more}>
        <RecentRows count={1} />
      </TrayCard>
      <TrayCard title="Operations" description="Offline, 3 changes to sync" leading={<UsersIcon size={16} className="text-ink-muted" />} actions={<><IconButton size="sm" icon="settings" label="Members and access" />{lock}</>}>
        <RecentRows count={1} />
      </TrayCard>
      <TrayCard title="Recently connected on every computer you are signed in to" meta="12 today" actions={more}>
        <RecentRows count={1} />
      </TrayCard>
      <TrayCard title="Acme Infrastructure and all of its branch offices" description="1,204 entries in 86 folders, 12 open right now" actions={lock}>
        <RecentRows count={1} />
      </TrayCard>
      <TrayCard tone="waiting" title="Let an agent type 2 secrets into a server it named itself?" leading={<HandIcon size={16} className="text-warning" />} meta={<Tag tone="warning">Always asks</Tag>} inset="text">
        <p className="text-meta text-ink-muted">A question is never cut short.</p>
      </TrayCard>
      <Tray>
        <TrayHead title="2 messages on hold" description="Not sent. Send a new message and these go with it, or press Send now on one." wrap leading={<PauseCircleIcon size={16} className="text-ink-muted" />} />
        <TraySheet inset="text">
          <p className="text-meta text-ink-muted">A second line that says what to do wraps.</p>
        </TraySheet>
      </Tray>
    </div>
  );
}

function Collapsible() {
  const [open, setOpen] = useState(true);
  return (
    <div className="grid w-full grid-cols-4 items-start gap-5">
      <Labeled label="Click the title">
        <TrayCard collapsible open={open} onOpenChange={setOpen} title="Acme Infrastructure" description="19 entries, 2 open" actions={lock}>
          <TreeRows />
        </TrayCard>
      </Labeled>
      <Labeled label="Closed">
        <TrayCard collapsible defaultOpen={false} title="Acme Infrastructure" description="19 entries, 2 open" actions={lock}>
          <TreeRows />
        </TrayCard>
      </Labeled>
      <Labeled label="Hover">
        <Force states={["hover"]} on="button">
          <TrayCard collapsible defaultOpen={false} title="Earlier" meta="8">
            <RecentRows />
          </TrayCard>
        </Force>
      </Labeled>
      <Labeled label="Focus">
        <Force states={["focus"]} on="button">
          <TrayCard collapsible title="Earlier" meta="8">
            <RecentRows count={2} />
          </TrayCard>
        </Force>
      </Labeled>
    </div>
  );
}

function Insets() {
  return (
    <Row className="w-full items-start gap-5">
      <Labeled label='inset="rows"' className="w-72">
        <TrayCard title="Favorites">
          <RecentRows count={2} />
        </TrayCard>
      </Labeled>
      <Labeled label='inset="text"' className="w-72">
        <TrayCard title="What agents learned" meta={<Tag>New</Tag>} inset="text">
          <p className="text-body text-ink-secondary">db-01 has no index on orders. Searches by customer read the whole table.</p>
        </TrayCard>
      </Labeled>
      <Labeled label='inset="none"' className="w-96">
        <TrayCard title="Chats" inset="none">
          <div className="px-3">
            <SettingsRow title="Use memory" description="Chats remember what they learn." toggle={<Switch checked onChange={noop} />} />
            <SettingsRow title="Play a sound" description="When a chat needs you." toggle={<Switch checked={false} onChange={noop} />} />
          </div>
        </TrayCard>
      </Labeled>
    </Row>
  );
}

function Tucked() {
  const pause = <PauseCircleIcon size={16} className="text-ink-muted" />;
  const next = "Claude reads them after this step";
  const box = <div className={cx("relative h-20 rounded-lg p-3 text-body text-ink-muted", SHEET)}>Message Claude</div>;
  const under = (head: ReactNode) => (
    <div>
      <Tray tucked>
        {head}
        <div className="px-1 pb-1">
          <ListRow nested>Check the free space on nas-01 too</ListRow>
        </div>
      </Tray>
      {box}
    </div>
  );
  return (
    <Row className="w-full items-start gap-5">
      <Labeled label="Wide" className="w-120">{under(<TrayHead title="2 messages waiting" leading={pause} meta={next} wrap />)}</Labeled>
      <Labeled label="Narrow, with wrap" className="w-64">{under(<TrayHead title="2 messages waiting" leading={pause} meta={next} wrap />)}</Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Patterns",
  summary: "A quiet gray tray that holds a title, with a crisp sheet on top that holds the content. The signature of the look.",
  examples: [
    { title: "Kinds", note: "A titled group of rows, a vault, one question, and a locked vault that is only the tray.", bare: true, render: Kinds },
    { title: "On a side pane", note: "The canvas and the tray are nearly the same gray, so the line does the work.", on: "canvas", render: Kinds },
    { title: "The title line", note: "36px, or 52px with a second line. What the rows start with stands under the title.", on: "sheet", render: Heads },
    { title: "Opens and closes", note: "The title is the button. Closed, only the tray is left.", on: "canvas", render: Collapsible },
    { title: "Under the next box", note: "With tucked the box that follows is the sheet, and the tray's sides run into it.", on: "sheet", render: Tucked },
    { title: "Space in the sheet", on: "sheet", render: Insets },
  ],
};

export default show;
