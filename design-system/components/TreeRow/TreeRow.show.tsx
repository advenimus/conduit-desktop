import { useState, type ReactNode } from "react";
import { forced, Labeled, Row, type Show } from "../../catalogue/show";
import { FolderIcon, FolderOpenIcon, LockIcon, StarFilledIcon } from "../../icons";
import { EntryChip, type EntryChipType } from "../EntryChip/EntryChip";
import { IconButton } from "../IconButton/IconButton";
import { Tag } from "../Tag/Tag";
import { TrayCard } from "../TrayCard/TrayCard";
import { TreeRow, type TreeRowProps } from "./TreeRow";

interface Entry {
  name: string;
  type: EntryChipType;
  meta?: string;
  live?: boolean;
  favorite?: boolean;
}

interface Folder {
  name: string;
  count: number;
  entries: readonly Entry[];
}

const FOLDERS: readonly Folder[] = [
  {
    name: "Databases",
    count: 3,
    entries: [
      { name: "db-01", type: "ssh", meta: "10.0.20.4", live: true },
      { name: "db-02 (replica)", type: "ssh", meta: "10.0.20.5" },
      { name: "redis-cache", type: "ssh", meta: "10.0.20.9" },
    ],
  },
  { name: "Office", count: 3, entries: [] },
  {
    name: "Production",
    count: 7,
    entries: [
      { name: "DC-01", type: "rdp", meta: "10.0.10.5", favorite: true },
      { name: "Grafana", type: "web", meta: "grafana.acme.example", favorite: true },
      { name: "lb-01", type: "ssh", meta: "10.0.10.2" },
      { name: "web-01", type: "ssh", meta: "10.0.10.11", live: true, favorite: true },
    ],
  },
  { name: "Staging", count: 3, entries: [] },
];

const LOOSE: readonly Entry[] = [
  { name: "Domain Admin", type: "credential", meta: "svc-admin" },
  { name: "Postgres admin", type: "credential", meta: "postgres" },
  { name: "Runbook", type: "document" },
];

const folderIcon = (open: boolean) => {
  const Icon = open ? FolderOpenIcon : FolderIcon;
  return <Icon size={16} className="text-entry-folder" />;
};

function Name({ name, favorite, locked }: { name: string; favorite?: boolean; locked?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate">{name}</span>
      {locked && <LockIcon size={16} className="shrink-0 text-ink-muted" />}
      {favorite && <StarFilledIcon size={12} className="shrink-0 text-favorite" />}
    </span>
  );
}

function EntryRow({ entry, depth, ...rest }: { entry: Entry; depth: number } & Partial<TreeRowProps>) {
  return (
    <TreeRow
      depth={depth}
      leading={<EntryChip size="sm" flat type={entry.type} live={entry.live} title={entry.live ? "Connected" : undefined} />}
      live={entry.live}
      meta={entry.meta}
      aria-description={[entry.live && "Connected", entry.meta].filter(Boolean).join(", ") || undefined}
      {...rest}
    >
      <Name name={entry.name} favorite={entry.favorite} />
    </TreeRow>
  );
}

function VaultTree({ addresses = true }: { addresses?: boolean }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(["Databases", "Production"]));
  const [selected, setSelected] = useState("lb-01");
  const toggle = (name: string) => setOpen((prev) => new Set(prev.has(name) ? [...prev].filter((n) => n !== name) : [...prev, name]));
  const row = (entry: Entry, depth: number) => (
    <EntryRow
      key={entry.name}
      entry={addresses ? entry : { ...entry, meta: undefined }}
      depth={depth}
      selected={selected === entry.name}
      tabIndex={selected === entry.name ? 0 : -1}
      onClick={() => setSelected(entry.name)}
    />
  );
  return (
    <div role="tree" aria-label="Acme Infrastructure entries" className="flex flex-col">
      {FOLDERS.map((folder) => (
        <div key={folder.name}>
          <TreeRow depth={0} tabIndex={-1} expanded={open.has(folder.name)} onToggle={() => toggle(folder.name)} onClick={() => toggle(folder.name)} leading={folderIcon(open.has(folder.name))} meta={folder.count}>
            {folder.name}
          </TreeRow>
          {open.has(folder.name) && <div role="group">{folder.entries.map((entry) => row(entry, 1))}</div>}
        </div>
      ))}
      {LOOSE.map((entry) => row(entry, 0))}
    </div>
  );
}

function Sidebar() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="At the sidebar's width" className="w-72">
        <TrayCard title="Acme Infrastructure" description="19 entries, 2 open" actions={<IconButton size="sm" icon="lock" label="Lock" />}>
          <VaultTree />
        </TrayCard>
      </Labeled>
      <Labeled label="Under 260px, no addresses" className="w-60">
        <TrayCard title="Acme Infrastructure" description="19 entries, 2 open">
          <VaultTree addresses={false} />
        </TrayCard>
      </Labeled>
    </Row>
  );
}

const WEB: Entry = { name: "web-01", type: "ssh", meta: "10.0.10.11" };

const DEEP: readonly Entry[] = [
  { name: "nw-app-01", type: "ssh", meta: "172.16.101.201" },
  { name: "nw-db", type: "ssh", meta: "10.1.1.2" },
  { name: "Grafana", type: "web", meta: "grafana.internal.acme.example" },
];

function Sample({ label, className = "w-56", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <Labeled label={label} className={className}>
      <div role="tree" aria-label={label}>
        {children}
      </div>
    </Labeled>
  );
}

function VaultTag({ name }: { name: string }) {
  return (
    <Tag className="max-w-full">
      <span className="line-clamp-1 break-all text-center whitespace-normal">{name}</span>
    </Tag>
  );
}

function States() {
  return (
    <Row className="items-start gap-x-5 gap-y-4">
      <Sample label="Rest">
        <EntryRow entry={WEB} depth={0} />
      </Sample>
      <Sample label="Hover">
        <EntryRow entry={WEB} depth={0} {...forced("hover")} />
      </Sample>
      <Sample label="Pressed">
        <EntryRow entry={WEB} depth={0} {...forced("hover", "active")} />
      </Sample>
      <Sample label="Selected">
        <EntryRow entry={WEB} depth={0} selected />
      </Sample>
      <Sample label="Focus">
        <EntryRow entry={WEB} depth={0} tabIndex={0} {...forced("focus")} />
      </Sample>
      <Sample label="Selected with focus">
        <EntryRow entry={WEB} depth={1} selected tabIndex={0} {...forced("focus")} />
      </Sample>
      <Sample label="Open session">
        <EntryRow entry={{ ...WEB, live: true }} depth={0} />
      </Sample>
      <Sample label="Open session, selected">
        <EntryRow entry={{ ...WEB, live: true }} depth={0} selected />
      </Sample>
      <Sample label="Over the plan's limit">
        <TreeRow depth={0} leading={<EntryChip size="sm" flat type="ssh" />} meta="10.0.10.14" dimmed>
          <Name name="web-02" locked />
        </TreeRow>
      </Sample>
      <Sample label="A drop would land here">
        <TreeRow depth={1} expanded={false} leading={folderIcon(false)} meta={3} dropTarget>
          Staging
        </TreeRow>
      </Sample>
      <Sample label="Actions under the pointer">
        <TreeRow depth={0} expanded={false} leading={folderIcon(false)} trailing={<IconButton size="sm" icon="ellipsis" label="More" />} {...forced("hover")}>
          Office
        </TreeRow>
      </Sample>
      <Sample label="Rename">
        <TreeRow depth={0} leading={<EntryChip size="sm" flat type="ssh" />} selected rename={{ value: "web-01", label: "Rename web-01", onDone: () => {} }}>
          web-01
        </TreeRow>
      </Sample>
      <Sample label="Long name and address">
        <EntryRow entry={{ name: "web-01 (behind the old load balancer, Frankfurt)", type: "ssh", meta: "10.0.10.11", favorite: true }} depth={0} />
      </Sample>
      <Sample label="Long address, three levels deep">
        <EntryRow entry={{ name: "Grafana", type: "web", meta: "grafana.internal.acme.example" }} depth={3} />
      </Sample>
      <Sample label="Room for every address" className="w-64">
        {DEEP.map((entry) => (
          <EntryRow key={entry.name} entry={entry} depth={1} />
        ))}
      </Sample>
      <Sample label="Too narrow for the long number" className="w-52">
        {DEEP.map((entry) => (
          <EntryRow key={entry.name} entry={entry} depth={1} />
        ))}
      </Sample>
      <Sample label="From several vaults" className="w-64">
        <EntryRow entry={WEB} depth={0} place={<Tag>Personal</Tag>} />
        <EntryRow entry={{ ...WEB, name: "stg-web-01", favorite: true }} depth={0} place={<VaultTag name="Acme Infrastructure" />} />
        <EntryRow entry={{ ...WEB, name: "Customer portal web server, Montreal" }} depth={0} place={<VaultTag name="Acme Infrastructure" />} />
      </Sample>
      <Sample label="Several vaults in a wide tree" className="w-120">
        <EntryRow entry={WEB} depth={0} place={<VaultTag name="Acme Infrastructure and its branch offices" />} />
        <EntryRow entry={{ ...WEB, name: "Customer portal web server, Montreal" }} depth={0} place={<VaultTag name="Acme Infrastructure and its branch offices" />} />
      </Sample>
      <Sample label="Drawings without a chip">
        <TreeRow depth={0} expanded leading="folderOpen" meta={1}>
          Production
        </TreeRow>
        <TreeRow depth={1} leading="terminal">
          web-01
        </TreeRow>
      </Sample>
    </Row>
  );
}

const show: Show = {
  group: "Lists",
  summary: "One entry or folder in a tree, moved in by how deep it is.",
  examples: [
    { title: "States", on: ["sheet", "canvas"], render: States },
    { title: "In the vault sidebar", note: "Folders are heavier than entries. In a narrow sidebar the addresses go first, so names keep their room.", on: "canvas", bare: true, render: Sidebar },
  ],
};

export default show;
