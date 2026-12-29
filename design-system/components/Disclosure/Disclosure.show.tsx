import { useState } from "react";
import { Column, Force, Labeled, Row, type ForcedState, type Show } from "../../catalogue/show";
import { CodeBlock } from "../CodeBlock/CodeBlock";
import { ListRow } from "../ListRow/ListRow";
import { StatusText } from "../StatusDot/StatusDot";
import { Disclosure } from "./Disclosure";

const OUTPUT = "nginx.service is active (running) since Monday.";

function State({ label, states, open = false }: { label: string; states?: readonly ForcedState[]; open?: boolean }) {
  const part = (
    <Disclosure label="Runs" meta="Done" defaultOpen={open}>
      {OUTPUT}
    </Disclosure>
  );
  return (
    <Labeled label={label} className="w-64">
      {states ? (
        <Force states={states} on="button">
          {part}
        </Force>
      ) : (
        part
      )}
    </Labeled>
  );
}

function States() {
  return (
    <Row className="items-start gap-x-5 gap-y-4">
      <State label="Closed" />
      <State label="Hover" states={["hover"]} />
      <State label="Pressed" states={["hover", "active"]} />
      <State label="Focus" states={["focus"]} />
      <State label="Open" open />
    </Row>
  );
}

function Rows() {
  const [open, setOpen] = useState(true);
  return (
    <Column className="max-w-96 gap-1">
      <Disclosure label="Runs" meta={<StatusText tone="success" icon="check">Done</StatusText>} open={open} onOpenChange={setOpen}>
        Checked the disk on db-01. 52% used, nothing to clean up.
      </Disclosure>
      <Disclosure label={<span className="font-mono">read_file</span>} icon="fileText" summary={<span>You allowed it here</span>} meta="2 s">
        Read 120 lines of /etc/nginx/nginx.conf.
      </Disclosure>
      <Disclosure label={<span className="font-mono">psql acme -c 'select mean_ms, calls, query from slow_queries limit 4'</span>} summary={<span className="font-mono">terminal_execute</span>} meta={<StatusText spinner>Running</StatusText>}>
        Nothing yet.
      </Disclosure>
    </Column>
  );
}

function Flush() {
  return (
    <Column className="max-w-96 gap-1">
      <Disclosure label="Also applies" meta={2} flush defaultOpen>
        <ListRow leading="fileText" wideInset onClick={() => {}}>
          Production network
        </ListRow>
        <ListRow leading="fileText" wideInset onClick={() => {}}>
          Patch window
        </ListRow>
      </Disclosure>
      <Disclosure label="Command" flush defaultOpen>
        <CodeBlock>systemctl status nginx</CodeBlock>
      </Disclosure>
    </Column>
  );
}

const show: Show = {
  group: "Content",
  summary: "One line that opens to show more: a command and what it printed.",
  examples: [
    { title: "States", on: ["sheet", "canvas"], render: States },
    { title: "Steps, with a summary and how each went", on: ["canvas", "overlay"], render: Rows },
    { title: "Flush", note: "For rows or a code block, which bring their own surface.", render: Flush },
  ],
};

export default show;
