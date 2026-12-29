import type { ReactNode } from "react";
import { Force, Labeled, Row, type Show } from "../../catalogue/show";
import { ToastCard } from "./ToastCard";

const noop = () => {};

/** As wide as the messages in the window's corner. */
function Corner({ children }: { children: ReactNode }) {
  return <div className="flex w-92 flex-col gap-2">{children}</div>;
}

function Kinds() {
  return (
    <Row className="items-start gap-6">
      <Corner>
        <ToastCard type="success" title="Username copied" onClose={noop} />
        <ToastCard type="info" title="Your plan has changed" message="Relaunch to apply all updates." actions={[{ id: "relaunch", label: "Relaunch", variant: "primary", onClick: noop }]} onClose={noop} />
      </Corner>
      <Corner>
        <ToastCard type="warning" title="Sync paused" message="The vault folder is not reachable. Changes are kept on this device." actions={[{ id: "retry", label: "Retry", onClick: noop }]} onClose={noop} />
        <ToastCard type="error" title="No password available" onClose={noop} />
      </Corner>
    </Row>
  );
}

function AsksAndUpdates() {
  return (
    <Row className="items-start gap-6">
      <Labeled label="A chat that waits">
        <Corner>
          <ToastCard
            type="waiting"
            title="The shop feels slow today needs you"
            message="Run a command on db-01?"
            actions={[
              { id: "allow", label: "Allow once", variant: "primary", onClick: noop },
              { id: "deny", label: "Deny", onClick: noop },
              { id: "open", label: "Open chat", onClick: noop },
            ]}
            onClose={noop}
          />
        </Corner>
      </Labeled>
      <Labeled label="An update, ready">
        <Corner>
          <ToastCard
            type="success"
            title="Update ready"
            message="Version 9.9.0 is ready to install."
            actions={[
              { id: "install", label: "Restart now", variant: "primary", icon: "refresh", onClick: noop },
              { id: "later", label: "Later", onClick: noop },
              { id: "website", label: "Download from the website", icon: "externalLink", onClick: noop },
            ]}
            onClose={noop}
          />
        </Corner>
      </Labeled>
    </Row>
  );
}

function Progress() {
  return (
    <Row className="items-start gap-6">
      <Corner>
        <ToastCard type="info" title="Update available" message="Version 9.9.0 is available." progress={{ percent: 0, leftLabel: "0% downloaded" }} onClose={noop} />
        <ToastCard type="info" title="Downloading the update" progress={{ percent: 45, leftLabel: "45%", rightLabel: "12 MB of 27 MB, 3 MB/s" }} onClose={noop} />
      </Corner>
      <Corner>
        <ToastCard type="info" title="Importing entries" progress={{ percent: 100 }} onClose={noop} />
        <ToastCard type="info" title="Downloading from remote" progress={{ percent: 48, leftLabel: "File 10/12: Downloading", rightLabel: "121 MB / 250 MB, 12 MB/s" }} onClose={noop} />
      </Corner>
    </Row>
  );
}

function States() {
  return (
    <Row className="items-start gap-6">
      <Labeled label="The pointer on Dismiss">
        <Corner>
          <Force states={["hover"]} on='button[aria-label="Dismiss"]'>
            <ToastCard type="success" title="Username copied" onClose={noop} />
          </Force>
        </Corner>
      </Labeled>
      <Labeled label="Focus on Dismiss">
        <Corner>
          <Force states={["focus"]} on='button[aria-label="Dismiss"]'>
            <ToastCard type="success" title="Username copied" onClose={noop} />
          </Force>
        </Corner>
      </Labeled>
      <Labeled label="Long words">
        <Corner>
          <ToastCard
            type="error"
            title="Could not connect to web-01 behind the old load balancer in Frankfurt"
            message="No answer from web-01.production.eu-central.acme-infrastructure.example.internal:22"
            onClose={noop}
          />
        </Corner>
      </Labeled>
      <Labeled label="A server's whole answer">
        <Corner>
          <ToastCard
            type="error"
            title="Could not start the command"
            message="The server closed the connection while the command was starting. It sent: channel 0: open failed: administratively prohibited: open failed. The user deploy may not open a shell on this host, because the account is limited to file transfers by the rule Match Group sftp-only in the server's own settings. Ask the person who runs the server to allow a shell for this account, or pick another login for this entry."
            onClose={noop}
          />
        </Corner>
      </Labeled>
      <Labeled label="Nothing to close">
        <Corner>
          <ToastCard type="info" title="Opening Acme Infrastructure" />
        </Corner>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Overlays",
  summary: "Says that something happened, in the corner of the window.",
  examples: [
    { title: "Kinds", note: "Each kind has its own drawing, so color is never the only sign.", on: "canvas", render: Kinds },
    { title: "States", on: "sheet", render: States },
    { title: "With actions", note: "One filled button at most. If a screen asks for two, only the first is.", on: "canvas", render: AsksAndUpdates },
    { title: "With progress", on: "canvas", render: Progress },
  ],
};

export default show;
