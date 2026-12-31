import { Column, forced, Labeled, Row, type Show } from "../../catalogue/show";
import { IconButton } from "../IconButton/IconButton";
import { CodeBlock } from "./CodeBlock";

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq2wqk7mFv3Zr0yVt0m8V5n2Kp7Qb0sXy3Wc1dLr9aT deploy@acme";
const COMMAND = 'claude mcp add --transport stdio --scope project conduit -e CONDUIT_SOCKET_PATH="/run/conduit/conduit.sock" -- "/opt/conduit/conduit-mcp"';
const OUTPUT = "systemctl status nginx\n● nginx.service - A high performance web server\n   Active: active (running) since Mon 2026-12-21; 4 days ago";

function Blocks() {
  return (
    <Column className="max-w-96">
      <Labeled label="One line">
        <CodeBlock>{"ssh-keygen -t ed25519 -C deploy@acme"}</CodeBlock>
      </Labeled>
      <Labeled label="With an action">
        <CodeBlock actions={<IconButton size="sm" icon="copy" label="Copy" />}>{"ssh-keygen -t ed25519 -C deploy@acme"}</CodeBlock>
      </Labeled>
      <Labeled label="Just copied">
        <CodeBlock actions={<IconButton size="sm" icon="check" label="Copy" tone="success" />}>{"ssh-keygen -t ed25519 -C deploy@acme"}</CodeBlock>
      </Labeled>
      <Labeled label="Several lines">
        <CodeBlock actions={<IconButton size="sm" icon="copy" label="Copy" />}>{OUTPUT}</CodeBlock>
      </Labeled>
      <Labeled label="Focused, one line">
        <CodeBlock {...forced("focus")} actions={<IconButton size="sm" icon="copy" label="Copy" />}>{KEY}</CodeBlock>
      </Labeled>
      <Labeled label="Focused, several lines">
        <CodeBlock {...forced("focus")} actions={<IconButton size="sm" icon="copy" label="Copy" />}>{OUTPUT}</CodeBlock>
      </Labeled>
    </Column>
  );
}

function Headed() {
  const copy = <IconButton size="sm" icon="copy" label="Copy code" />;
  return (
    <Column className="max-w-96">
      <Labeled label="With its language">
        <CodeBlock header="bash" actions={copy}>{"sudo systemctl restart nginx"}</CodeBlock>
      </Labeled>
      <Labeled label="Several lines, scrolls sideways">
        <CodeBlock header="Code" actions={copy}>{`${OUTPUT}\n${KEY}`}</CodeBlock>
      </Labeled>
      <Labeled label="Focused">
        <CodeBlock {...forced("focus")} header="sh" actions={copy}>{OUTPUT}</CodeBlock>
      </Labeled>
      <Labeled label="A long title, no action">
        <CodeBlock header="a-very-long-name-of-a-language-that-someone-typed-after-the-three-ticks-of-a-block">{"uptime"}</CodeBlock>
      </Labeled>
    </Column>
  );
}

function Long() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Scrolls sideways, under the button" className="w-64">
        <CodeBlock actions={<IconButton size="sm" icon="copy" label="Copy" />}>{KEY}</CodeBlock>
      </Labeled>
      <Labeled label="Wraps, for keys and fingerprints" className="w-64">
        <CodeBlock wrap actions={<IconButton size="sm" icon="copy" label="Copy" />}>{KEY}</CodeBlock>
      </Labeled>
      <Labeled label="A command wraps between its words" className="w-84">
        <CodeBlock wrap actions={<IconButton size="sm" icon="copy" label="Copy" />}>{COMMAND}</CodeBlock>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Content",
  summary: "Commands and output, exactly as typed.",
  examples: [
    { title: "Kinds", on: ["sheet", "overlay"], render: Blocks },
    { title: "With a header", on: ["sheet", "overlay"], render: Headed },
    { title: "Long lines", on: ["sheet", "canvas"], render: Long },
  ],
};

export default show;
