import type { ReactNode } from "react";
import { Labeled, type Show } from "../../catalogue/show";
import { PageHeader } from "../PageHeader/PageHeader";
import { Banner } from "./Banner";

const noop = () => {};

function Stack({ children }: { children: ReactNode }) {
  return <div className="-m-5 flex flex-col gap-5 self-stretch py-5">{children}</div>;
}

function Kinds() {
  return (
    <Stack>
      <Banner tone="info" actions={[{ label: "Sync settings", onClick: noop }]}>
        This vault syncs to your other computers.
      </Banner>
      <Banner tone="warn" actions={[{ label: "Review changes", onClick: noop, primary: true }, { label: "Later", onClick: noop }]}>
        3 changes from your other computers need a look.
      </Banner>
      <Banner tone="lock" actions={[{ label: "Take over", onClick: noop, primary: true }]}>
        This vault is open on another computer.
      </Banner>
      <Banner tone="warn" icon="wifiOff" status={false} align="center" actions={[{ label: "Reconnect", onClick: noop }]}>
        You are offline. Your vaults still work.
      </Banner>
    </Stack>
  );
}

function States() {
  return (
    <Stack>
      <Banner tone="warn" icon="lock" actions={[{ label: "Encrypt now", onClick: noop, disabled: true }]}>
        This entry has 2 secrets saved without encryption.
      </Banner>
      <Banner tone="info" icon="key">
        1 encrypted secret is no longer used in any notes.
      </Banner>
      <Banner tone="warn" onDismiss={noop}>
        Owner check skipped (dev). This vault's owner tag is left as it is.
      </Banner>
      <Banner tone="info" actions={[{ label: "Sync settings", onClick: noop }]} onDismiss={noop}>
        This vault syncs to your other computers.
      </Banner>
    </Stack>
  );
}

const LONG_DEVICE = "Northwind Operations Center Workstation 14, second floor by the window";

function Long() {
  return (
    <div className="flex w-full flex-col gap-4">
      <Labeled label="In a narrow window the message wraps and nothing is cut off" className="w-96">
        <Banner tone="warn" actions={[{ label: "It's correct", onClick: noop }]}>
          Someone flagged this article as possibly out of date: the server was rebuilt last week and the steps no longer match.
        </Banner>
        <Banner tone="info" onDismiss={noop}>
          Another Conduit account is using Acme Infrastructure until January 4.
        </Banner>
      </Labeled>
      <Labeled label="Buttons that would squeeze the message go on a line of their own, at the right edge" className="w-215 max-w-full">
        <Banner tone="lock" actions={[{ label: "Use here instead", onClick: noop, primary: true }, { label: "Close vault", onClick: noop }]}>
          Acme Infrastructure is open on another device. Your open connections keep running.
        </Banner>
        <Banner tone="info" actions={[{ label: `Stop waiting for ${LONG_DEVICE}`, onClick: noop }, { label: "Open now", onClick: noop, primary: true }]}>
          Waiting for the newest copy of this vault from {LONG_DEVICE}.
        </Banner>
      </Labeled>
    </div>
  );
}

const NOTES_ACTIONS = [
  { label: "Ask the agent", onClick: noop },
  { label: "Split by headings", onClick: noop, primary: true },
  { label: "Dismiss", onClick: noop },
];

function Page({ label, className }: { label: string; className: string }) {
  return (
    <Labeled label={label} className={className}>
      <div className="@container overflow-hidden rounded-lg border border-hairline">
        <div className="border-b border-hairline px-4 py-5 @xl:px-6">
          <PageHeader kind="entry" title="web-01" meta="SSH" />
        </div>
        <Banner tone="warn" icon="lock" inset="page" actions={[{ label: "Encrypt now", onClick: noop }]}>
          1 secret in these notes is stored unencrypted.
        </Banner>
        <Banner tone="info" icon="notes" inset="page" actions={NOTES_ACTIONS}>
          These notes look like a knowledge base. Move them into articles?
        </Banner>
        <p className="px-4 py-5 text-body text-ink-secondary @xl:px-6">Front web server of the shop.</p>
      </div>
    </Labeled>
  );
}

function InPage() {
  return (
    <div className="flex w-full flex-col gap-6">
      <Page label="On the page's edges, 24px in" className="w-full" />
      <div className="flex flex-wrap items-start gap-6">
        <Page label="Under 576px, 16px in. The actions go under the words" className="w-100" />
        <Page label="300px" className="w-75" />
      </div>
    </div>
  );
}

const show: Show = {
  group: "Status",
  summary: "One line across the top of a page about the whole vault or the connection.",
  examples: [
    { title: "Kinds", on: ["sheet", "canvas"], render: Kinds },
    { title: "Inside a page", note: 'inset="page". The drawing and the last action line up with the page.', on: "sheet", render: InPage },
    { title: "Waiting, without an action and with a close button", render: States },
    { title: "Long words", render: Long },
  ],
};

export default show;
