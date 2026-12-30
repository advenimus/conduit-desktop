import { useState, type ReactNode } from "react";
import { cx } from "../shared/cx";
import { SHEET } from "../shared/surfaces";
import { Force, Labeled, Row, type ForcedState, type Show } from "../../catalogue/show";
import { ChevronDownIcon, DesktopIcon, FileTextIcon, GlobeIcon, KeyIcon, ServerAltIcon, TerminalIcon } from "../../icons";
import { Button } from "../Button/Button";
import { Card } from "../Card/Card";
import { EntryChip } from "../EntryChip/EntryChip";
import { IconButton } from "../IconButton/IconButton";
import { StatusDot } from "../StatusDot/StatusDot";
import { Tag } from "../Tag/Tag";
import { ListRow } from "./ListRow";

const noop = () => {};
const SSH = <TerminalIcon size={16} className="text-entry-ssh" />;

function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex flex-col gap-px", className ?? "w-72")}>{children}</div>;
}

function StateRow({ label, states, children }: { label: string; states: readonly ForcedState[]; children: ReactNode }) {
  return (
    <Labeled label={label} className="w-56">
      <Force states={states} on="button, .group\/row">
        {children}
      </Force>
    </Labeled>
  );
}

function States() {
  return (
    <Row className="items-start gap-x-5 gap-y-4">
      <Labeled label="Rest" className="w-56">
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop}>web-01</ListRow>
      </Labeled>
      <StateRow label="Hover" states={["hover"]}>
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop}>web-01</ListRow>
      </StateRow>
      <StateRow label="Pressed" states={["hover", "active"]}>
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop}>web-01</ListRow>
      </StateRow>
      <Labeled label="Selected" className="w-56">
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop} selected>web-01</ListRow>
      </Labeled>
      <StateRow label="Focus" states={["focus"]}>
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop}>web-01</ListRow>
      </StateRow>
      <StateRow label="Selected with focus" states={["focus"]}>
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop} selected>web-01</ListRow>
      </StateRow>
      <Labeled label="Disabled" className="w-56">
        <ListRow leading={SSH} meta="Here now" onClick={noop} disabled>web-01</ListRow>
      </Labeled>
      <Labeled label="Long name" className="w-56">
        <ListRow leading={SSH} meta="10.0.10.11" onClick={noop}>web-01 (behind the old load balancer, Frankfurt)</ListRow>
      </Labeled>
    </Row>
  );
}

function SidePane() {
  const [open, setOpen] = useState("web");
  const sessions = [
    { id: "web", name: "web-01", icon: SSH },
    { id: "db", name: "db-01", icon: SSH },
    { id: "dc", name: "DC-01", icon: <DesktopIcon size={16} className="text-entry-rdp" /> },
  ];
  return (
    <Row className="items-start gap-8">
      <Labeled label="Actions cover the meta under the pointer">
        <List>
          {sessions.map(({ id, name, icon }) => (
            <ListRow
              key={id}
              leading={icon}
              meta={<StatusDot state="connected" />}
              selected={open === id}
              onClick={() => setOpen(id)}
              trailingOverlay
              trailing={<IconButton size="sm" icon="close" label={`Close ${name}`} />}
            >
              {name}
            </ListRow>
          ))}
        </List>
      </Labeled>
      <Labeled label="The same, as if the pointer were on it">
        <List>
          <Force states={["hover"]} on=".group\/row">
            <ListRow leading="message" meta="4m ago" onClick={noop} trailingOverlay trailing={<IconButton size="sm" icon="close" label="Close" />}>
              The shop feels slow today. What's going on
            </ListRow>
          </Force>
          <Force states={["hover"]} on=".group\/row">
            <ListRow leading="message" meta="4m ago" selected onClick={noop} trailingOverlay trailing={<IconButton size="sm" icon="close" label="Close" />}>
              Check last night's backups on every server
            </ListRow>
          </Force>
          <Force states={["focus"]} on="button">
            <ListRow leading="message" meta="4m ago" onClick={noop} trailingOverlay trailing={<IconButton size="sm" icon="close" label="Close" />}>
              Renew the certificate on lb-01 before Friday
            </ListRow>
          </Force>
        </List>
      </Labeled>
    </Row>
  );
}

function ChatRows() {
  const row = (name: string, meta: string) => (
    <ListRow leading="message" meta={meta} onClick={noop}>
      {name}
    </ListRow>
  );
  return (
    <List>
      {row("Weekly patch round", "Mar 12")}
      <Force states={["hover"]} on=".group\/row">
        {row("Under the pointer", "9:50 AM")}
      </Force>
      <ListRow leading="message" meta="8:53 AM" onClick={noop} selected>
        The chosen one
      </ListRow>
      <ListRow leading="message" meta="2:23 AM" detail="From Night watch" onClick={noop}>
        Night watch
      </ListRow>
      <ListRow leading="message" meta="Yesterday" detail="From Night watch" onClick={noop} selected>
        Night watch, chosen
      </ListRow>
    </List>
  );
}

const NIGHT_RUN = {
  leading: "message",
  meta: "2:23 AM",
  detail: <span className="block truncate">From Night watch over the shop and the servers behind it</span>,
  onClick: noop,
  trailingOverlay: true,
  trailing: (
    <>
      <IconButton size="sm" icon="pin" label="Pin" />
      <IconButton size="sm" icon="archive" label="Archive" />
    </>
  ),
} as const;

function FurtherLine() {
  const tags = <span className="mt-0.5 flex gap-1.5"><Tag>prod</Tag><Tag>windows</Tag></span>;
  const key = <KeyIcon size={16} className="text-entry-credential" />;
  return (
    <Row className="items-start gap-8">
      <Labeled label="In a side pane, then under the pointer">
        <List>
          <ListRow leading="message" meta="8:53 AM" onClick={noop}>Certificates that end this month</ListRow>
          <ListRow {...NIGHT_RUN}>Night watch over the web servers</ListRow>
          <Force states={["hover"]} on=".group\/row">
            <ListRow {...NIGHT_RUN}>Night watch over the web servers</ListRow>
          </Force>
          <Force states={["hover"]} on=".group\/row">
            <ListRow {...NIGHT_RUN} selected>Night watch over the web servers</ListRow>
          </Force>
        </List>
      </Labeled>
      <Labeled label="Under a description" className="w-96">
        <Card inset="rows">
          <ListRow leading={key} description="svc-backup" meta="Dec 12" onClick={noop}>Backup</ListRow>
          <ListRow leading={key} description="svc-admin" detail={tags} meta="17m ago" onClick={noop}>Domain Admin</ListRow>
          <Force states={["hover"]} on=".group\/row">
            <ListRow leading={key} description="svc-admin" detail={tags} meta="17m ago" onClick={noop} trailingOverlay trailing={<IconButton size="sm" icon="copy" label="Copy" />}>
              Domain Admin
            </ListRow>
          </Force>
          <ListRow checked onCheckedChange={noop} description="svc-admin" detail={tags} meta="17m ago">Domain Admin</ListRow>
        </Card>
      </Labeled>
    </Row>
  );
}

function InSight() {
  const actions = (off = false) => (
    <>
      <Button size="sm" variant="ghost" disabled={off}>Send now</Button>
      <IconButton size="sm" icon="pencil" label="Edit" disabled={off} />
      <IconButton size="sm" icon="trash" label="Remove" disabled={off} />
    </>
  );
  return (
    <List className="w-120">
      <ListRow nested trailingVisible trailing={actions()}>Check the free space on nas-01 too</ListRow>
      <ListRow nested trailingVisible trailing={actions()}>Do not restart anything on web-01 before 22:00, the sale is still on, and tell me first</ListRow>
      <ListRow leading="clock" detail="Being sent" trailingVisible trailing={actions(true)}>Is the backup job running right now?</ListRow>
    </List>
  );
}

function Wrapping() {
  const actions = (off = false) => ({
    trailingVisible: true,
    trailingWraps: true,
    trailing: (
      <>
        <Button size="sm" variant="ghost" disabled={off}>Send now</Button>
        <IconButton size="sm" icon="pencil" label="Edit" disabled={off} />
        <IconButton size="sm" icon="trash" label="Remove" disabled={off} />
      </>
    ),
  });
  const rows = (
    <>
      <ListRow {...actions()} nested>Check the free space on nas-01 too</ListRow>
      <ListRow {...actions(true)} leading="clock" detail="Being sent">Do not restart web-01</ListRow>
    </>
  );
  return (
    <Row className="items-start gap-8">
      <Labeled label="288px"><List className="w-72">{rows}</List></Labeled>
      <Labeled label="176px"><List className="w-44">{rows}</List></Labeled>
    </Row>
  );
}

function Nested() {
  const fold = <span className="flex h-4 w-chip shrink-0 items-center justify-center text-ink-muted"><ChevronDownIcon size={12} /></span>;
  return (
    <Row className="items-start gap-8">
      <Labeled label="The sessions of a chat">
        <List>
          <ListRow leading="message" meta="4m ago" onClick={noop}>The shop feels slow today</ListRow>
          <ListRow nested leading={fold} onClick={noop}>
            <span className="text-meta text-ink-muted">2 open sessions</span>
          </ListRow>
          <ListRow nested leading={<EntryChip type="ssh" size="sm" />} meta={<StatusDot state="connected" />} onClick={noop} selected>web-01</ListRow>
          <ListRow nested leading={<EntryChip type="ssh" size="sm" />} meta={<StatusDot state="connected" />} onClick={noop}>db-01</ListRow>
          <ListRow leading="message" meta="8:53 AM" onClick={noop}>Weekly patch round</ListRow>
        </List>
      </Labeled>
      <Labeled label="Under a row of two lines" className="w-72">
        <ListRow leading={SSH} description="10.0.10.11" onClick={noop}>web-01</ListRow>
        <ListRow nested wideInset leading="fileText" onClick={noop}>Runbook</ListRow>
      </Labeled>
    </Row>
  );
}

function ContentList() {
  return (
    <Row className="items-start gap-8">
      <Labeled label='size="lg", in a card' className="w-96">
        <div className={cx("rounded-lg p-1", SHEET)}>
          <ListRow size="lg" leading={SSH} meta="Now" onClick={noop}>web-01</ListRow>
          <ListRow size="lg" leading={<DesktopIcon size={16} className="text-entry-rdp" />} meta="52m ago" onClick={noop}>DC-01</ListRow>
          <ListRow size="lg" leading={<GlobeIcon size={16} className="text-entry-web" />} meta="3h ago" onClick={noop}>Grafana</ListRow>
          <ListRow size="lg" leading={<ServerAltIcon size={16} className="text-entry-vnc" />} meta="Yesterday" onClick={noop}>Build Mac</ListRow>
        </div>
      </Labeled>
      <Labeled label="With a second line" className="w-96">
        <div className={cx("rounded-lg p-1", SHEET)}>
          <ListRow leading={SSH} description="10.0.10.11" meta="17m ago" onClick={noop}>web-01</ListRow>
          <ListRow leading={<GlobeIcon size={16} className="text-entry-web" />} description="grafana.acme.example" meta={<Tag tone="warning">Offline</Tag>} onClick={noop} selected>Grafana</ListRow>
          <ListRow leading={<FileTextIcon size={16} className="text-entry-document" />} wideInset meta="Dec 12" onClick={noop}>Runbook</ListRow>
          <ListRow size="lg" leading={<FileTextIcon size={16} className="text-ink-muted" />} detail="Restart nginx after a certificate change" onClick={noop}>Restart the shop</ListRow>
          <ListRow leading={<KeyIcon size={16} className="text-entry-credential" />} description="svc-admin" detail={<span className="flex gap-1.5"><Tag>prod</Tag><Tag>windows</Tag></span>} onClick={noop}>Domain Admin</ListRow>
        </div>
      </Labeled>
    </Row>
  );
}

const ADDRESSES = [
  { name: "web-01", address: "10.0.10.11", when: "17m ago", icon: SSH },
  { name: "DC-01", address: "dc01.acme.example", when: "Yesterday", icon: <DesktopIcon size={16} className="text-entry-rdp" /> },
] as const;

function OneOrTwoLines() {
  const list = (
    <Card inset="rows">
      <div className="@container/list">
        <List className="w-full">
          {ADDRESSES.map(({ name, address, when, icon }) => (
            <ListRow key={name} size="lg" leading={icon} meta={when} onClick={noop} trailingOverlay trailing={<IconButton size="sm" icon="infoCircle" label="View info" />}>
              <span className="flex min-w-0 flex-col @xs/list:flex-row @xs/list:items-baseline @xs/list:gap-3">
                <span className="truncate">{name}</span>
                <span className="truncate text-meta font-normal text-ink-muted">{address}</span>
              </span>
            </ListRow>
          ))}
        </List>
      </div>
    </Card>
  );
  return (
    <Row className="items-start gap-8">
      <Labeled label="With room, 38px" className="w-96">{list}</Labeled>
      <Labeled label="Without, 44px" className="w-72">{list}</Labeled>
      <Labeled label="The same, under the pointer" className="w-72">
        <Force states={["hover"]} on=".group\/row">{list}</Force>
      </Labeled>
    </Row>
  );
}

function Checks() {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(["web-01"]));
  const pick = (name: string, on: boolean) => setPicked((prev) => new Set(on ? [...prev, name] : [...prev].filter((p) => p !== name)));
  return (
    <List className="w-96">
      {["web-01", "db-02 (replica)"].map((name) => (
        <ListRow key={name} checked={picked.has(name)} onCheckedChange={(on) => pick(name, on)} description="Deleted 2 days ago on Office iMac">
          {name}
        </ListRow>
      ))}
      <ListRow checked={false} onCheckedChange={noop} disabled description="Erased permanently">
        old-gateway
      </ListRow>
    </List>
  );
}

const show: Show = {
  group: "Lists",
  summary: "One thing in a list: a session, a chat, a file. The whole row is one target.",
  examples: [
    { title: "States", on: ["sheet", "canvas"], render: States },
    { title: "In a side pane", note: "30px high. Actions wait until the pointer or the keyboard is on the row.", on: "canvas", render: SidePane },
    { title: "The chosen one", note: "In a side pane the name says it too: ink, weight 500.", on: ["canvas", "overlay"], render: ChatRows },
    { title: "With a further line", note: "It runs to the row's right edge. The drawing, the time and the actions stay beside the name.", on: "canvas", render: FurtherLine },
    { title: "Actions always in sight", note: "For a short list that is there for its actions. They stand on the line of the name.", on: ["tray", "sheet"], render: InSight },
    { title: "Actions under the words", note: "With trailingWraps, in a row under 256px.", on: "tray", render: Wrapping },
    { title: "Under the row it belongs to", note: "What it starts with stands under the first word of that row.", on: "canvas", render: Nested },
    { title: "In a page", note: "38px with one line, 44px with two. Names are ink at weight 500.", render: ContentList },
    { title: "One line or two, by the room", note: "The row takes the height its words need.", render: OneOrTwoLines },
    { title: "To pick several", note: "The whole row ticks the box.", on: "overlay", render: Checks },
  ],
};

export default show;
