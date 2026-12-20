import { useState, type ReactNode } from "react";
import {
  Button,
  CodeBlock,
  Disclosure,
  FieldLabel,
  Hint,
  IconButton,
  InlineCode,
  InlineNote,
  ListRow,
  PageHeader,
  SectionHeader,
  StatusDot,
  StatusText,
  SubTab,
  SubTabList,
  TextInput,
  type StatusDotState,
} from "..";
import { Demo, GallerySection } from "./Section";

function Column({ children, width = "max-w-[720px]" }: { children: ReactNode; width?: string }) {
  return <div className={`flex w-full flex-col gap-2 ${width}`}>{children}</div>;
}

const DOT_STATES: ReadonlyArray<StatusDotState> = ["connected", "connecting", "disconnected", "idle"];

function Headers() {
  return (
    <Demo label="PageHeader (20/28 title, one meta line, actions), SectionHeader (12/16, 600, muted)">
      <Column>
        <PageHeader title="Northwind Infrastructure" meta="19 entries and 5 folders" actions={<Button icon="plus">New entry</Button>} />
        <div className="mt-4">
          <SectionHeader title="Needs you" actions={<IconButton size="sm" icon="ellipsis" label="More" />} />
          <SectionHeader title="Recent connections" description="The last ten sessions you opened." />
        </div>
      </Column>
    </Demo>
  );
}

function Status() {
  return (
    <Demo label="StatusDot (8px; only connecting moves) and StatusText (a dot, a 16px icon or a live spinner, then one word)">
      {DOT_STATES.map((state) => (
        <span key={state} className="flex items-center gap-1.5 text-meta text-ink-muted">
          <StatusDot state={state} />
          {state}
        </span>
      ))}
      <StatusText dot="connected">Connected</StatusText>
      <StatusText tone="warning" icon="alertTriangle">
        Needs you
      </StatusText>
      <StatusText icon="pauseCircle">Paused</StatusText>
      <StatusText tone="danger" icon="circleX">
        Failed
      </StatusText>
      <StatusText spinner>Running</StatusText>
    </Demo>
  );
}

function TranscriptEvents() {
  const [open, setOpen] = useState(true);
  return (
    <Demo label="InlineNote (tones, strong, sm) and Disclosure (summary lines, kept mounted): transcript events with no box; the opened part sits in a well">
      <Column>
        <InlineNote icon="notes" action={<Button variant="link" size="sm">Review</Button>}>
          Saved a memory about the backup schedule
        </InlineNote>
        <InlineNote>Rewind a chat to try a different answer from any of your messages.</InlineNote>
        <InlineNote icon="alertCircle" tone="danger" emphasis="strong">
          The agent stopped: the host did not answer.
        </InlineNote>
        <InlineNote icon="alertTriangle" tone="warning">
          Full auto: the agent acts without asking.
        </InlineNote>
        <InlineNote icon="bookmark" size="sm">
          3 memories loaded
        </InlineNote>
        <Disclosure label={<span className="font-mono">run_command</span>} meta={<StatusText tone="success" icon="check">Done</StatusText>} open={open} onOpenChange={setOpen}>
          <CodeBlock>{"systemctl status nginx\n● nginx.service - A high performance web server\n   Active: active (running)"}</CodeBlock>
        </Disclosure>
        <Disclosure label={<span className="font-mono">read_file</span>} meta="2 s">
          Read 120 lines of /etc/nginx/nginx.conf.
        </Disclosure>
        <Disclosure
          label={<span className="font-mono">ls -la /var/log</span>}
          summary={<span className="font-mono">run_command</span>}
          meta={<StatusText spinner>Running</StatusText>}
          keepMounted
        >
          Kept in the page while closed.
        </Disclosure>
        <Disclosure label="Also applies" meta={2} flush defaultOpen>
          <ListRow description="A list of rows opens flush, without the well">Production network</ListRow>
        </Disclosure>
      </Column>
    </Demo>
  );
}

function Code() {
  return (
    <Demo label="InlineCode in running text, CodeBlock with an action and with wrapping">
      <Column>
        <p className="text-body text-ink-secondary">
          Add <InlineCode>192.0.2.10 windows-server.local</InlineCode> to <InlineCode>/etc/hosts</InlineCode>, then reconnect.
        </p>
        <CodeBlock actions={<IconButton size="sm" icon="copy" label="Copy" />}>{"ssh-keygen -t ed25519 -C deploy@northwind"}</CodeBlock>
        <CodeBlock wrap>{"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq2wqk7mFv3Zr0yVt0m8V5n2Kp7Qb0sXy3Wc1dLr9aT deploy@northwind"}</CodeBlock>
      </Column>
    </Demo>
  );
}

function Fields() {
  return (
    <Demo label="FieldLabel and Hint, for labels that stay their own element">
      <Column width="max-w-[420px]">
        <FieldLabel htmlFor="gallery-backup-folder">Backup folder</FieldLabel>
        <TextInput id="gallery-backup-folder" defaultValue="~/Documents/Conduit backups" />
        <Hint className="mt-1">Backups older than 30 days are removed.</Hint>
      </Column>
    </Demo>
  );
}

function SubTabsDemo() {
  const [shown, setShown] = useState("chat");
  const [tabs, setTabs] = useState(["web-01", "db-02"]);
  return (
    <Demo label="SubTabList and SubTab: a chat's sessions, closable, with the state dot">
      <Column>
        <div className="border-b border-divider bg-editor px-2 pt-1.5">
          <SubTabList label="Sessions of this chat">
            <SubTab selected={shown === "chat"} onSelect={() => setShown("chat")} icon="message" label="Chat" />
            {tabs.map((id) => (
              <SubTab
                key={id}
                selected={shown === id}
                onSelect={() => setShown(id)}
                icon="terminal"
                label={id}
                after={<StatusDot state={id === "web-01" ? "connected" : "connecting"} />}
                onClose={() => {
                  setTabs((prev) => prev.filter((t) => t !== id));
                  if (shown === id) setShown("chat");
                }}
                closeLabel={`Close ${id}`}
              />
            ))}
          </SubTabList>
        </div>
      </Column>
    </Demo>
  );
}

export function ContentSection() {
  return (
    <GallerySection id="content" title="PageHeader, status, transcript events, code, field text, sub-tabs">
      <Headers />
      <Status />
      <TranscriptEvents />
      <Code />
      <Fields />
      <SubTabsDemo />
    </GallerySection>
  );
}
