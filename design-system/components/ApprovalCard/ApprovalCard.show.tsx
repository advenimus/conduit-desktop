import type { ReactNode } from "react";
import { Labeled, Row, forced, type Show } from "../../catalogue/show";
import { cx } from "../shared/cx";
import { Button } from "../Button/Button";
import { Tag } from "../Tag/Tag";
import { TextInput } from "../TextInput/TextInput";
import { ApprovalCard, type ApprovalCardProps } from "./ApprovalCard";

const WAITING = "Waiting for your OK";
const VAULT = { label: "Vault", value: "Acme Infrastructure" };
const COMMAND = "psql acme -c 'create index concurrently on orders (customer_id)'";
const LONG = Array.from({ length: 24 }, (_, i) => `echo "step ${i + 1}: rotate the log of web-${String(i + 1).padStart(2, "0")}"`).join("\n");

function Answers({ allow = "Allow once" }: { allow?: string }) {
  return (
    <>
      <Button size="sm" variant="primary">{allow}</Button>
      <Button size="sm" title="Allow changes on this asset for the rest of this chat">This asset</Button>
      <Button size="sm">Deny</Button>
    </>
  );
}

const StrictAnswers = () => (
  <>
    <Button size="sm">Deny</Button>
    <Button size="sm">Allow once</Button>
    <span className="text-meta text-ink-muted">Always asks, in every approval mode</span>
  </>
);

const command: ApprovalCardProps = {
  title: "Run a command?",
  meta: WAITING,
  code: COMMAND,
  facts: [{ label: "Asset", value: "db-01" }, VAULT],
  reason: "This chat is in Ask for changes, so changes need your OK.",
};

function Card({ label, children }: { label: string; children: ReactNode }) {
  return <Labeled label={label} className="w-md">{children}</Labeled>;
}

function Questions() {
  return (
    <Row className="items-start gap-6">
      <Card label="A command">
        <ApprovalCard {...command} actions={<Answers />} />
      </Card>
      <Card label="With the keyboard on it, after the question before was answered">
        <ApprovalCard {...command} {...forced("focus")} tabIndex={-1} actions={<Answers />} />
      </Card>
      <Card label="Always asks: the mark is red and the words say so">
        <ApprovalCard {...command} title="Delete an entry?" tone="danger" code="entry_delete web-02" facts={[{ label: "Asset", value: "web-02" }, VAULT]} reason={undefined} actions={<StrictAnswers />} />
      </Card>
      <Card label="A secret">
        <ApprovalCard title="Show a secret to an agent?" icon="lock" tone="danger" actions={<StrictAnswers />} reason="Agents can type this secret into its own asset without seeing it. Allow only if the value itself must be shown.">
          <p>
            <span className="text-ink">Claude</span> wants to see the plain value of <span className="text-ink">Domain Admin</span> in the vault <span className="text-ink">Acme Infrastructure</span>.
          </p>
        </ApprovalCard>
      </Card>
      <Card label="A scheduled chat">
        <ApprovalCard
          title="Change the scheduled chat Nightly backup check?"
          meta={WAITING}
          facts={[
            { label: "Name", value: "Nightly backup check" },
            { label: "Each run", value: "Look at last night's backups on every server and tell me which ones failed." },
            { label: "When", value: <>Every day at 6:00 <Tag tone="warning" className="ml-1">Changed</Tag></> },
            { label: "Vaults", value: "Every open vault" },
          ]}
          actions={<Answers allow="Change it" />}
        />
      </Card>
    </Row>
  );
}

function Answering() {
  return (
    <Row className="items-start gap-6">
      <Card label="Sending the answer">
        <ApprovalCard
          {...command}
          actions={
            <>
              <Button size="sm" variant="primary" loading>Allow once</Button>
              <Button size="sm" disabled>This asset</Button>
              <Button size="sm" disabled>Deny</Button>
            </>
          }
        />
      </Card>
      <Card label="Saying why not">
        <ApprovalCard
          {...command}
          actions={
            <>
              <TextInput aria-label="Note for the agent" placeholder="Optional: tell the agent why" className="min-w-0 flex-1" />
              <Button variant="ghost">Back</Button>
              <Button variant="danger">Deny</Button>
            </>
          }
        />
      </Card>
      <Card label="The answer did not go through">
        <ApprovalCard {...command} actions={<Answers />} error="Could not send your answer. Try again." />
      </Card>
      <Card label="Long code scrolls in its own box">
        <ApprovalCard {...command} code={LONG} codeNote="This is long. Scroll to read all of it before you answer." actions={<Answers />} />
      </Card>
    </Row>
  );
}

const CHATS = [
  { width: "w-80", server: "db-01" },
  { width: "w-56", server: "db-01" },
  { width: "w-56", server: "reporting-db-01.branch-office.acme.example" },
] as const;

function InAChat() {
  return (
    <Row className="items-start gap-10">
      {CHATS.map(({ width, server }) => (
        <div key={width + server} className={cx("flex flex-col gap-3 text-body text-ink", width)}>
          <p>I can add the index now. Nothing goes offline.</p>
          <ApprovalCard {...command} title={<>Run a command on <span className="inline-block">{server}?</span></>} facts={[VAULT]} actions={<Answers />} />
        </div>
      ))}
    </Row>
  );
}

const show: Show = {
  group: "Patterns",
  summary: "One question that waits for the person: an amber tray with the question, and a sheet with what would happen and the answers.",
  examples: [
    { title: "Questions", render: Questions },
    { title: "In a narrow chat", note: "Amber draws the eye to the question first. A server's name moves to the next line whole, and breaks only when it is longer than the line.", render: InAChat },
    { title: "While answering", render: Answering },
  ],
};

export default show;
