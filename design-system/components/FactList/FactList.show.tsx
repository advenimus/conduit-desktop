import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { IconButton } from "../IconButton/IconButton";
import { Tag } from "../Tag/Tag";
import { Fact, FactList } from "./FactList";

const FINGERPRINT = "SHA256:u1Yk0p8eJ3cVx7bQmZr4TtN2oLhWsK9fGdRiAaE5Xy0";

const copy = (what: string) => <IconButton size="sm" icon="copy" label={`Copy ${what}`} />;

function Beside() {
  return (
    <Column className="max-w-96">
      <FactList>
        <Fact label="From vault">Acme Infrastructure</Fact>
        <Fact label="Exported by">Dana Rivera-Montgomery</Fact>
        <Fact label="Exported">Dec 12, 2026 at 09:41</Fact>
        <Fact label="Scope">Whole vault</Fact>
      </FactList>
    </Column>
  );
}

function InAQuestion() {
  return (
    <Column className="max-w-96">
      <FactList size="meta">
        <Fact label="Name">
          Nightly backup check <Tag tone="warning">Changed</Tag>
        </Fact>
        <Fact label="Each run">Look at last night's backups on db-01 and db-02, and write down every one that failed or took longer than an hour.</Fact>
        <Fact label="When">Every day at 07:00</Fact>
        <Fact label="Vault">Acme Infrastructure</Fact>
      </FactList>
    </Column>
  );
}

function Above() {
  return (
    <Row className="items-start gap-12">
      <Labeled label="280px" className="w-70">
        <FactList layout="above">
          <Fact label="Host" mono actions={copy("host")}>
            10.0.10.11
          </Fact>
          <Fact
            label="Password"
            mono
            actions={
              <>
                <IconButton size="sm" icon="eye" label="Show password" />
                {copy("password")}
              </>
            }
          >
            ••••••••••••
          </Fact>
          <Fact label="Fingerprint" mono actions={copy("fingerprint")}>
            {FINGERPRINT}
          </Fact>
          <Fact label="Modified">2 days ago</Fact>
        </FactList>
      </Labeled>
      <Labeled label="160px, the button goes under the value" className="w-40">
        <FactList layout="above">
          <Fact label="Host" mono actions={copy("host")}>
            db-primary.prod.acme.example
          </Fact>
        </FactList>
      </Labeled>
    </Row>
  );
}

function WithActions() {
  return (
    <Column className="max-w-96 gap-8">
      <FactList>
        <Fact label="Host" mono actions={copy("host")}>
          10.0.10.11
        </Fact>
        <Fact label="User name" mono actions={copy("user name")}>
          svc-admin
        </Fact>
        <Fact label="Fingerprint" mono actions={copy("fingerprint")}>
          {FINGERPRINT}
        </Fact>
        <Fact label="Last used">17 minutes ago</Fact>
      </FactList>
      <FactList size="meta">
        <Fact label="Tool" mono actions={copy("tool")}>
          ssh_execute
        </Fact>
        <Fact label="Error" mono actions={copy("error")}>
          HOST_UNREACHABLE
        </Fact>
      </FactList>
    </Column>
  );
}

function LongWords() {
  return (
    <Column className="max-w-72">
      <FactList>
        <Fact label="Trusted SHA-256 fingerprint of the gateway">Checked</Fact>
        <Fact label="Address">https://grafana.monitoring.internal.acme.example/d/overview?orgId=1&amp;refresh=30s</Fact>
      </FactList>
    </Column>
  );
}

const show: Show = {
  group: "Content",
  summary: "Quiet labels and their values, sometimes with a button to copy one.",
  examples: [
    { title: "Labels beside the values", note: "One column for the labels, as wide as the longest.", on: ["sheet", "overlay"], render: Beside },
    { title: "In a question", note: 'size="meta": the facts support the question.', on: ["sheet", "well"], render: InAQuestion },
    { title: "Labels above the values", note: "For a narrow column, such as the side of an entry's page.", render: Above },
    { title: "With buttons", note: "They stay on the value's first line, in one column at the right.", render: WithActions },
    { title: "Long words", note: "The labels take 40% at most.", render: LongWords },
  ],
};

export default show;
