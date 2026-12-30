import { cx } from "../shared/cx";
import { Force, Labeled, type ForcedState, type Show } from "../../catalogue/show";
import { StatusText } from "../StatusDot/StatusDot";
import { TrayCard } from "../TrayCard/TrayCard";
import { Timeline, TimelineItem } from "./Timeline";

const noop = () => {};
const denied = <StatusText tone="danger">Denied</StatusText>;

function One({ label, states = [], still = false }: { label: string; states?: readonly ForcedState[]; still?: boolean }) {
  return (
    <Labeled label={label} className="w-72">
      <Force states={states} on="button">
        <Timeline>
          <TimelineItem subject="web-01" time="2m ago" onClick={still ? undefined : noop}>Ran a command</TimelineItem>
        </Timeline>
      </Force>
    </Labeled>
  );
}

function States() {
  return (
    <div className="flex flex-wrap gap-5">
      <One label="Rest" />
      <One label="Hover" states={["hover"]} />
      <One label="Pressed" states={["hover", "active"]} />
      <One label="Focus" states={["focus"]} />
      <One label="Nothing to open" still />
    </div>
  );
}

function OnHome({ className }: { className?: string }) {
  return (
    <TrayCard title="Agent activity" className={cx(className ?? "w-96 max-w-full")}>
      <Timeline>
        <TimelineItem subject="web-01" time="2m ago" onClick={noop}>Ran a command</TimelineItem>
        <TimelineItem subject="db-01" time="4m ago" onClick={noop}>Read a terminal</TimelineItem>
        <TimelineItem time="11m ago">Listed entries</TimelineItem>
        <TimelineItem subject="DC-01" time="24m ago" onClick={noop}>Looked at a remote desktop</TimelineItem>
        <TimelineItem subject="Domain Admin" outcome={denied} time="41m ago" onClick={noop}>Read a credential</TimelineItem>
        <TimelineItem subject="api-01" time="1h ago" onClick={noop}>Ran a command</TimelineItem>
      </Timeline>
    </TrayCard>
  );
}

function Long() {
  return (
    <TrayCard title="Agent activity" className="w-80 max-w-full">
      <Timeline>
        <TimelineItem subject="api-01" place="Acme Infrastructure" time="2m ago" onClick={noop}>Ran a command</TimelineItem>
        <TimelineItem subject="DC-01" place="Acme Infrastructure" time="34m ago" onClick={noop}>Looked at a remote desktop</TimelineItem>
        <TimelineItem subject="Domain Admin for the Frankfurt office" place="Acme Infrastructure" outcome={denied} time="41m ago" onClick={noop}>
          Read a credential
        </TimelineItem>
        <TimelineItem subject="grafana.acme.example" place="Lab" time="Yesterday" onClick={noop}>Looked at a website</TimelineItem>
      </Timeline>
    </TrayCard>
  );
}

const show: Show = {
  group: "Lists",
  summary: "What happened, one thing after the other, held together by a thin line.",
  examples: [
    { title: "States", render: States },
    { title: "On Home", note: "The line runs from ring to ring and stops at the last one. An outcome shows only when it is worth a look.", bare: true, render: OnHome },
    { title: "Several vaults, long words", note: "The vault gives way first, in its own gray, and leaves when only a few letters would be left. Then the name. How it ended and when are always whole.", bare: true, render: Long },
  ],
};

export default show;
