import type { ReactElement } from "react";
import { Force, Labeled, Matrix, Row, type Show } from "../../catalogue/show";
import { ServerIcon, StarFilledIcon } from "../../icons";
import { ListRow } from "../ListRow/ListRow";
import { EntryChip, type EntryChipSize, type EntryChipType } from "./EntryChip";

const noop = () => {};
const SIZES: readonly EntryChipSize[] = ["sm", "md", "lg"];
const TYPES: Readonly<Record<EntryChipType, string>> = {
  ssh: "SSH",
  rdp: "RDP",
  vnc: "VNC",
  web: "Web",
  credential: "Login",
  sshkey: "SSH key",
  document: "Document",
  command: "Command",
};
const TYPE_NAMES = Object.keys(TYPES) as EntryChipType[];
const SIZE_LABEL: Readonly<Record<EntryChipSize, string>> = { sm: "sm, in a tree", md: "md, in a list", lg: "lg, by a title" };

function Types() {
  return (
    <Row className="gap-x-8 gap-y-6">
      {TYPE_NAMES.map((type) => (
        <Labeled key={type} label={TYPES[type]}>
          <Row>{SIZES.map((size) => <EntryChip key={size} type={type} size={size} />)}</Row>
        </Labeled>
      ))}
      <Labeled label="No type: a shell on this computer">
        <Row>{SIZES.map((size) => <EntryChip key={size} size={size} />)}</Row>
      </Labeled>
    </Row>
  );
}

const STATES = ["Rest", "Live", "Connecting", "Own icon", "Own color"] as const;

function States() {
  return (
    <Matrix rows={SIZES} columns={STATES} rowLabel={(size) => SIZE_LABEL[size]}>
      {(size, state) => {
        if (state === "Live") return <EntryChip type="ssh" size={size} live title="Connected" />;
        if (state === "Connecting") return size === "lg" ? <EntryChip type="ssh" size={size} connecting /> : null;
        if (state === "Own icon") return <EntryChip type="ssh" icon={ServerIcon} size={size} />;
        if (state === "Own color") return <EntryChip type="ssh" icon="cloud" color="#db2777" size={size} live />;
        return <EntryChip type="ssh" size={size} />;
      }}
    </Matrix>
  );
}

function Rows() {
  const row = (name: string, chip: ReactElement, address: string, selected = false) => (
    <ListRow leading={chip} meta={address} selected={selected} onClick={noop}>
      {name}
    </ListRow>
  );
  return (
    <Row className="items-start gap-8">
      <Labeled label="In a tree" className="w-72">
        <div className="flex flex-col">
          {row("db-01", <EntryChip size="sm" flat type="ssh" live />, "10.0.20.4")}
          <Force states={["hover"]} on="button">{row("web-01", <EntryChip size="sm" flat type="ssh" live />, "10.0.10.11")}</Force>
          {row("DC-01", <EntryChip size="sm" flat type="rdp" live />, "10.0.10.5", true)}
          {row("Grafana", <EntryChip size="sm" flat type="web" />, "grafana.acme.example")}
          {row("Domain Admin", <EntryChip size="sm" flat type="credential" />, "svc-admin")}
        </div>
      </Labeled>
      <Labeled label="In a list" className="w-72">
        <div className="flex flex-col">
          <ListRow size="lg" leading={<EntryChip type="ssh" live />} meta="Now" onClick={noop}>web-01</ListRow>
          <ListRow size="lg" leading={<EntryChip type="rdp" live />} meta="Now" selected onClick={noop}>DC-01</ListRow>
          <ListRow size="lg" leading={<EntryChip type="vnc" />} meta="Yesterday" onClick={noop}>Build Mac</ListRow>
        </div>
      </Labeled>
    </Row>
  );
}

function Title() {
  return (
    <div className="flex items-center gap-3.5">
      <EntryChip type="ssh" size="lg" live title="Connected" />
      <div className="flex min-w-0 flex-col">
        <span className="flex items-center gap-2 text-title font-semibold text-ink">
          web-01 <StarFilledIcon size={16} className="text-favorite" title="Favorite" />
        </span>
        <span className="text-meta text-ink-muted">SSH</span>
      </div>
    </div>
  );
}

function Connecting() {
  return (
    <div className="flex h-56 flex-col items-center justify-center gap-4 self-stretch text-center">
      <EntryChip type="ssh" size="lg" connecting />
      <div className="flex flex-col">
        <span className="text-heading font-semibold text-ink">Connecting to api-01...</span>
        <span className="text-meta text-ink-muted tabular-nums">10.0.10.12</span>
      </div>
    </div>
  );
}

const show: Show = {
  group: "Patterns",
  summary: "A small square with the drawing of an entry's type in its color. It stands before the entry's name everywhere.",
  examples: [
    { title: "States", on: ["sheet", "canvas"], render: States },
    { title: "In rows", note: "The dot stands in a notch, so a hovered or selected row shows around it. In a tree the chips lie flat.", on: ["sheet"], render: Rows },
    { title: "Beside a page's title", render: Title },
    { title: "While connecting", note: "The line moves only as long as a connection is being made. With reduced motion there is none, and the words say it.", render: Connecting },
    { title: "Types", note: "Only the drawing has the color.", render: Types },
  ],
};

export default show;
