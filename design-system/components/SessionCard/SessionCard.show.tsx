import type { ReactNode } from "react";
import { cx } from "../shared/cx";
import { Force, Labeled, type ForcedState, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { EntryChip } from "../EntryChip/EntryChip";
import { IconButton } from "../IconButton/IconButton";
import { StatusDot, StatusText } from "../StatusDot/StatusDot";
import { SessionCard } from "./SessionCard";

const noop = () => {};

const WEB = `  Usage of /:   41.3%     Users logged in: 1
  Memory usage: 34%       IPv4 address:    10.0.10.11

deploy@web-01:~$ systemctl status nginx --no-pager
● nginx.service - A high performance web server
     Loaded: loaded (/lib/systemd/system/nginx.service)
     Active: active (running) since Mon 06:12:41 UTC
   Main PID: 1182 (nginx)
deploy@web-01:~$ tail -n 1 /var/log/nginx/access.log
10.0.10.2 - - [10:21:13] "GET /api/orders" 200 1840
deploy@web-01:~$`;

const DB = `postgres@db-01:~$ uptime
 10:24:07 up 96 days, 5:12, 1 user, load average: 7.81
postgres@db-01:~$`;

/** The newest line stands whole at the bottom; what does not fit fades out at the top. */
function Terminal({ children }: { children: string }) {
  const overflows = children.split("\n").length > 9;
  return (
    <span className={cx("relative block h-full overflow-hidden", overflows && "mask-t-from-70%")}>
      <pre className={cx("absolute inset-x-3.5 font-mono text-picture whitespace-pre text-ink-secondary", overflows ? "bottom-2.5" : "top-2.5")}>{children}</pre>
    </span>
  );
}

function Desktop() {
  return (
    <span className="flex h-full items-center justify-center bg-[#0b4a8f]">
      <span className="flex h-20 w-40 flex-col gap-1.5 rounded bg-[#f3f3f3] p-2.5">
        <span className="h-1.5 w-16 rounded-full bg-[#1b1b1b]/70" />
        <span className="h-1 w-28 rounded-full bg-[#1b1b1b]/25" />
        <span className="h-1 w-24 rounded-full bg-[#1b1b1b]/25" />
      </span>
    </span>
  );
}

const actions = (
  <>
    <IconButton size="sm" icon="key" label="Copy password" />
    <IconButton size="sm" icon="infoCircle" label="View info" />
  </>
);

const web = (
  <SessionCard name="web-01" description="Opened by you" chip={<EntryChip type="ssh" />} actions={actions} onClick={noop}>
    <Terminal>{WEB}</Terminal>
  </SessionCard>
);

function OnHome() {
  return (
    <div className="grid w-full max-w-3xl grid-cols-2 gap-3.5">
      {web}
      <SessionCard name="db-01" description="A chat is driving" chip={<EntryChip type="ssh" />} onClick={noop}>
        <Terminal>{DB}</Terminal>
      </SessionCard>
      <SessionCard name="DC-01" description="Opened by you" chip={<EntryChip type="rdp" />} onClick={noop}>
        <Desktop />
      </SessionCard>
      <SessionCard
        name="grafana.acme.example (behind the VPN, read only)"
        description="A chat is driving, in Acme Infrastructure and all its branch offices"
        chip={<EntryChip type="web" />}
        status={<StatusDot state="connecting" title="Reconnecting..." />}
        onClick={noop}
      >
        <span className="flex h-full items-center justify-center text-meta text-ink-muted">Click to show it</span>
      </SessionCard>
    </div>
  );
}

function State({ label, states, on = "button", children }: { label: string; states: readonly ForcedState[]; on?: string; children: ReactNode }) {
  return (
    <Labeled label={label} className="w-80">
      <Force states={states} on={on}>{children}</Force>
    </Labeled>
  );
}

function States() {
  return (
    <div className="flex flex-wrap gap-5">
      <State label="Rest" states={[]}>{web}</State>
      <State label="Hover" states={["hover"]} on=".group\/session">{web}</State>
      <State label="Pressed" states={["hover", "active"]}>{web}</State>
      <State label="Focus" states={["focus"]}>{web}</State>
      <Labeled label="Disabled" className="w-80">
        <SessionCard name="web-01" description="Opened by you" chip={<EntryChip type="ssh" />} disabled>
          <Terminal>{WEB}</Terminal>
        </SessionCard>
      </Labeled>
    </div>
  );
}

const takeOver = (
  <Button size="sm" icon="keyboard">
    Take over
  </Button>
);
const SHOW_SESSION = { "aria-label": "Show session", title: "Show session", onClick: noop };
const agentUses = "Agent is using it · SSH in Acme Infrastructure";

function InAChat() {
  return (
    <div className="flex w-full flex-wrap items-start gap-8">
      <div className="flex w-lg flex-col gap-3 text-body text-ink">
        <p>I'll start with the database.</p>
        <SessionCard layout="panel" name="db-01" description={agentUses} chip={<EntryChip type="ssh" />} control={takeOver} {...SHOW_SESSION}>
          <Terminal>{WEB}</Terminal>
        </SessionCard>
        <SessionCard
          layout="panel"
          name="web-01"
          description={<StatusText tone="warning" icon="keyboard" className="align-top">You have control</StatusText>}
          chip={<EntryChip type="ssh" />}
          control={<Button size="sm">Hand back</Button>}
          {...SHOW_SESSION}
        >
          <Terminal>{DB}</Terminal>
        </SessionCard>
        <SessionCard layout="panel" name="lb-01" description="This session is closed. · SSH in Acme Infrastructure" chip={<EntryChip type="ssh" />} status={null} />
      </div>
      <div className="w-72">
        <SessionCard layout="panel" name="reporting-db-01.branch-office.acme.example" description={agentUses} chip={<EntryChip type="ssh" />} control={takeOver} {...SHOW_SESSION}>
          <Terminal>{DB}</Terminal>
        </SessionCard>
      </div>
      <Labeled label="Under the pointer" className="w-72">
        <Force states={["hover"]} on=".group\/picture">
          <SessionCard layout="panel" name="DC-01" description="Opened by you" chip={<EntryChip type="rdp" />} {...SHOW_SESSION}>
            <Desktop />
          </SessionCard>
        </Force>
      </Labeled>
    </div>
  );
}

const show: Show = {
  group: "Patterns",
  summary: "An open session: what it shows right now, its name, and who is using it. On a page the whole card is one button; in a chat its words and its control stand over the picture.",
  examples: [
    { title: "States", render: States },
    { title: "On Home", note: "A terminal with more than fits, one that is nearly empty, a remote desktop, and a picture that has not come yet.", render: OnHome },
    { title: "In a chat", note: "The panel: its control is always in sight, and only the picture shows the session. A closed one is only its words.", render: InAChat },
  ],
};

export default show;
