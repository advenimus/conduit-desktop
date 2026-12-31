import { Labeled, Row, type Show } from "../../catalogue/show";
import { EntryChip } from "../EntryChip/EntryChip";
import { IconChip } from "./IconChip";

function BesideAName() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="A vault on this computer" className="w-64">
        <div className="flex items-center gap-3">
          <IconChip icon="lock" />
          <div className="min-w-0">
            <p className="text-heading font-medium text-ink">Acme Infrastructure</p>
            <p className="text-meta text-ink-muted">Last opened yesterday</p>
          </div>
        </div>
      </Labeled>
      <Labeled label="A team's vault" className="w-64">
        <div className="flex items-center gap-3">
          <IconChip icon="users" />
          <p className="text-heading font-medium text-ink">Operations</p>
        </div>
      </Labeled>
    </Row>
  );
}

function BesideAnEntry() {
  return (
    <Row className="gap-5">
      <IconChip icon="folder" />
      <EntryChip size="lg" type="ssh" />
      <EntryChip size="lg" type="credential" />
    </Row>
  );
}

const show: Show = {
  group: "Content",
  summary: "One quiet drawing in a plain chip, for what is not an entry.",
  examples: [
    { title: "Beside a name", on: ["overlay", "sheet"], render: BesideAName },
    { title: "Next to an entry's chip", note: "The same box. Only an entry's drawing has a color.", on: ["sheet", "canvas"], render: BesideAnEntry },
  ],
};

export default show;
