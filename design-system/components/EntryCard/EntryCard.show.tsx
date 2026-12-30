import { Force, Labeled, type ForcedState, type Show } from "../../catalogue/show";
import { EntryChip } from "../EntryChip/EntryChip";
import { IconButton } from "../IconButton/IconButton";
import { EntryCard } from "./EntryCard";

const noop = () => {};

const actions = (
  <>
    <IconButton size="sm" icon="key" label="Copy password" onClick={noop} />
    <IconButton size="sm" icon="infoCircle" label="View info" onClick={noop} />
  </>
);

const web = <EntryCard name="web-01" description="10.0.10.11" chip={<EntryChip type="ssh" />} actions={actions} onClick={noop} />;

function State({ label, states = [], on = "button" }: { label: string; states?: readonly ForcedState[]; on?: string }) {
  return (
    <Labeled label={label} className="w-60">
      <Force states={states} on={on}>{web}</Force>
    </Labeled>
  );
}

function States() {
  return (
    <div className="flex flex-wrap gap-5">
      <State label="Rest" />
      <State label="Hover" states={["hover"]} on=".group\/entry" />
      <State label="Pressed" states={["hover", "active"]} />
      <State label="Focus" states={["focus"]} />
      <Labeled label="Disabled" className="w-60">
        <EntryCard name="web-01" description="10.0.10.11" chip={<EntryChip type="ssh" />} disabled />
      </Labeled>
    </div>
  );
}

function Favorites() {
  return (
    <div className="grid w-full max-w-3xl auto-rows-fr grid-cols-3 gap-3.5">
      <EntryCard name="DC-01" description="10.0.10.5" chip={<EntryChip type="rdp" />} actions={actions} onClick={noop} />
      <EntryCard name="Grafana" description="grafana.acme.example" chip={<EntryChip type="web" />} actions={actions} onClick={noop} />
      <EntryCard name="Runbook" chip={<EntryChip type="document" />} actions={actions} onClick={noop} />
      <EntryCard
        name="web-01 (behind the old load balancer, Frankfurt)"
        description="web-01.frankfurt.warehouse.acme.example"
        chip={<EntryChip type="ssh" />}
        actions={actions}
        onClick={noop}
      />
      <EntryCard name="Build Mac" description="10.0.30.7 · Acme Infrastructure" chip={<EntryChip type="vnc" />} actions={actions} onClick={noop} />
    </div>
  );
}

function NamesOnly() {
  return (
    <div className="grid w-full max-w-3xl auto-rows-fr grid-cols-3 gap-3.5">
      <EntryCard name="DC-01" chip={<EntryChip type="rdp" />} actions={actions} onClick={noop} />
      <EntryCard name="Grafana" chip={<EntryChip type="web" />} actions={actions} onClick={noop} />
      <EntryCard name="web-01" chip={<EntryChip type="ssh" />} actions={actions} onClick={noop} />
    </div>
  );
}

const show: Show = {
  group: "Patterns",
  summary: "One entry as a small card: its chip, its name and its address. The whole card is one button.",
  examples: [
    { title: "States", note: "The actions show under the pointer and for the keyboard, and move nothing.", render: States },
    { title: "Favorites on Home", note: "Three in a row, all as high as the highest. A document has no address.", render: Favorites },
    { title: "Names only", note: "For a person who hides addresses.", render: NamesOnly },
  ],
};

export default show;
