import type { ReactNode } from "react";
import { Column, Labeled, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { IconSlot } from "../shared/IconSlot";
import { StatusText } from "../StatusDot/StatusDot";
import { InlineCode } from "../Text/Text";
import { SessionBar } from "./SessionBar";

/** A bar with a stretch of the screen under it, as in a session. */
function Over({ children }: { children: ReactNode }) {
  return (
    <div className="w-full overflow-hidden rounded-lg border border-sheet-line">
      {children}
      <div className="h-10 bg-sheet px-3 py-2 font-mono text-meta text-ink-secondary">deploy@web-01:~$</div>
    </div>
  );
}

function Driving({ who, what }: { who: string; what: string }) {
  return (
    <>
      <IconSlot icon="eye" className="shrink-0 text-ink-muted" />
      <span className="min-w-0 truncate text-ink">
        {who} is driving {what}
      </span>
      <span className="min-w-0 flex-1 truncate text-ink-muted">· you can watch</span>
      <Button size="sm" variant="primary" icon="keyboard" className="shrink-0">
        Take over
      </Button>
    </>
  );
}

function Manual({ name, vault }: { name: string; vault: string }) {
  const start = `Start a chat about ${name}`;
  return (
    <>
      <span className="max-w-3/5 shrink-0 truncate font-semibold text-ink">{name}</span>
      <span className="shrink-9999 truncate text-ink-muted">SSH in {vault}</span>
      <span className="hidden shrink-0 text-ink-muted @lg:inline">Opened by you</span>
      <span className="flex-1" />
      <Button size="sm" icon="message" iconWhenNarrow truncate aria-label={start} title={start}>
        {start}
      </Button>
    </>
  );
}

function Driver() {
  return (
    <Column className="max-w-160">
      <Over>
        <SessionBar>
          <Driving who="Claude Code" what="web-01" />
        </SessionBar>
      </Over>
      <Over>
        <SessionBar>
          <IconSlot icon="keyboard" className="shrink-0 text-ink-muted" />
          <span className="min-w-0 truncate text-ink">You have control of web-01</span>
          <span className="min-w-0 flex-1 truncate text-ink-muted">· the agent waits until you hand it back</span>
          <Button size="sm" variant="ghost" icon="message" iconWhenNarrow aria-label="Back to chat" title="Back to chat" className="shrink-0">
            Back to chat
          </Button>
          <Button size="sm">Hand back</Button>
        </SessionBar>
      </Over>
    </Column>
  );
}

function Opened() {
  return (
    <Column className="max-w-160">
      <Over>
        <SessionBar>
          <Manual name="web-01" vault="Work" />
        </SessionBar>
      </Over>
    </Column>
  );
}

function Command() {
  return (
    <Column className="max-w-160">
      <Over>
        <SessionBar>
          <StatusText spinner>Running</StatusText>
          <span className="flex-1" />
          <Button size="sm" icon="playerStopFilled">
            Stop
          </Button>
        </SessionBar>
      </Over>
      <Over>
        <SessionBar>
          <StatusText tone="danger" icon="circleX">
            Exited (1)
          </StatusText>
          <span className="flex-1" />
          <Button size="sm" icon="refresh">
            Re-run
          </Button>
        </SessionBar>
      </Over>
    </Column>
  );
}

function Autofill() {
  return (
    <Column className="max-w-160">
      <Over>
        <SessionBar>
          <span className="shrink-0 text-ink-muted tabular-nums">2/3</span>
          <span className="min-w-0 flex-1 truncate text-ink">Click the password field</span>
          <Button size="sm" icon="check">
            Done
          </Button>
          <Button size="sm" variant="ghost" icon="playerSkipForward">
            Skip
          </Button>
          <IconButton size="sm" icon="close" label="Cancel picker" className="-mr-1" />
        </SessionBar>
      </Over>
      <Over>
        <SessionBar>
          <span className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
            <span className="shrink-0 text-ink-secondary">Username</span>
            <InlineCode className="min-w-0 max-w-40 truncate">input#user_login</InlineCode>
            <span className="shrink-0 text-ink-secondary">Password</span>
            <InlineCode className="min-w-0 max-w-40 truncate">input#user_pass</InlineCode>
          </span>
          <Button size="sm" variant="primary" icon="floppy">
            Save
          </Button>
          <IconButton size="sm" icon="close" label="Cancel" className="-mr-1" />
        </SessionBar>
      </Over>
    </Column>
  );
}

const LONG = "reporting-db-01.branch-office.acme.example";
const LONG_VAULT = "Acme Infrastructure and all its branch offices";

function Narrow() {
  return (
    <div className="flex w-full flex-wrap items-start gap-5">
      <Labeled label="Opened by you" className="w-72">
        <Over>
          <SessionBar>
            <Manual name="web-01" vault="Work" />
          </SessionBar>
        </Over>
      </Labeled>
      <Labeled label="A chat is driving" className="w-72">
        <Over>
          <SessionBar>
            <Driving who="Claude Code" what="web-01" />
          </SessionBar>
        </Over>
      </Labeled>
    </div>
  );
}

function LongNames() {
  return (
    <Column className="max-w-160">
      <Over>
        <SessionBar>
          <Manual name={LONG} vault={LONG_VAULT} />
        </SessionBar>
      </Over>
      <Over>
        <SessionBar>
          <Driving who="The nightly database checker" what={LONG} />
        </SessionBar>
      </Over>
    </Column>
  );
}

const show: Show = {
  group: "Patterns",
  summary: "The one line over a session's screen: what the session is doing, and what can be done about it. It is as high in every state.",
  examples: [
    { title: "Who is driving", note: "A chat or an outside program has the session, or you took it over.", render: Driver },
    { title: "Opened by you", render: Opened },
    { title: "A command", render: Command },
    { title: "Picking sign-in fields", note: "One step at a time, then what was picked.", render: Autofill },
    { title: "Narrow", note: "Words are cut and buttons keep only their drawing. The bar stays one line.", render: Narrow },
    { title: "Long names", note: "The words that matter least are cut first.", render: LongNames },
  ],
};

export default show;
