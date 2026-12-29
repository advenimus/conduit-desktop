import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { ListRow } from "../ListRow/ListRow";
import { SettingsRow } from "../SettingsRow/SettingsRow";
import { Switch } from "../Switch/Switch";
import { Card } from "./Card";

const noop = () => {};

function OnAPage() {
  return (
    <Column className="max-w-96">
      <Card className="space-y-1 font-mono text-meta text-ink-secondary">
        <div>
          <span className="text-ink-muted">Error:</span> net::ERR_CERT_AUTHORITY_INVALID
        </div>
        <div>
          <span className="text-ink-muted">Issuer:</span> Acme Infrastructure Root CA
        </div>
        <div>
          <span className="text-ink-muted">Subject:</span> grafana.acme.example
        </div>
      </Card>
    </Column>
  );
}

function InADialog() {
  return (
    <Column className="max-w-80">
      <Card className="space-y-1">
        <p className="text-body text-ink">This vault is open on Office iMac.</p>
        <p className="text-meta text-ink-muted">2 sessions are still running there.</p>
      </Card>
      <Card>
        <p className="text-body text-ink">Laptop, used 2 hours ago</p>
      </Card>
    </Column>
  );
}

function Long() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="A long name breaks inside the card" className="w-64">
        <Card>
          <p className="text-body text-ink wrap-anywhere">server-in-the-old-warehouse-building.acme.example</p>
        </Card>
      </Labeled>
    </Row>
  );
}

function Insets() {
  return (
    <Row className="items-start gap-5">
      <Labeled label="text, 16px" className="w-64">
        <Card>
          <p className="text-body text-ink">Night watch</p>
          <p className="text-meta text-ink-muted">Every day at 2:30 AM</p>
        </Card>
      </Labeled>
      <Labeled label="rows, 4px" className="w-64">
        <Card inset="rows">
          <ListRow leading="circleCheck" meta="Done" onClick={noop}>
            Today at 2:13 AM
          </ListRow>
          <ListRow leading="circleX" meta="Failed" onClick={noop}>
            Yesterday at 2:13 AM
          </ListRow>
        </Card>
      </Labeled>
      <Labeled label="none, its rows bring their own" className="w-72">
        <Card inset="none">
          <div className="px-3">
            <SettingsRow title="Play a sound" toggle={<Switch checked onChange={noop} />} />
            <SettingsRow title="Use memory" toggle={<Switch checked={false} onChange={noop} />} />
          </div>
        </Card>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Content",
  summary: "A sheet around things that belong together.",
  examples: [
    { title: "On a page", on: ["sheet", "canvas"], render: OnAPage },
    { title: "In a dialog", on: "overlay", render: InADialog },
    { title: "Space inside", note: "4px in a side pane, where 16px would cut the words.", on: "canvas", render: Insets },
    { title: "Long words", on: "canvas", render: Long },
  ],
};

export default show;
