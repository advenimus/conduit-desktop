import { Labeled, Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { Spinner } from "./Spinner";

function Sizes() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="12px, beside small text">
        <Spinner size={12} />
      </Labeled>
      <Labeled label="16px">
        <Spinner />
      </Labeled>
      <Labeled label="24px, alone in a pane">
        <Spinner size={24} label="Loading" />
      </Labeled>
    </Row>
  );
}

function WithWords() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="Quiet">
        <Spinner small text="Loading agent activity" className="text-ink-muted" />
      </Labeled>
      <Labeled label="Smaller">
        <Spinner small size={12} text="Checking..." className="text-ink-muted" />
      </Labeled>
      <Labeled label="In a dialog">
        <Spinner text="Comparing..." />
      </Labeled>
      <Labeled label="Long words" className="w-56">
        <Spinner text="Looking for other copies of Acme Infrastructure..." className="text-ink-secondary" />
      </Labeled>
    </Row>
  );
}

function WhereItSits() {
  return (
    <Row className="gap-5">
      <Spinner label="Running" className="text-ink-muted" />
      <Button loading loadingLabel="Opening...">
        Open session
      </Button>
      <Button variant="primary" loading loadingLabel="Testing...">
        Test connection
      </Button>
      <Spinner size={24} className="text-(--c-progress)" label="Loading vault" />
    </Row>
  );
}

const show: Show = {
  group: "Status",
  summary: "Something is happening right now and will end by itself.",
  examples: [
    { title: "Sizes", render: Sizes },
    { title: "With words", note: "The words say what is being waited for.", render: WithWords },
    { title: "Where it sits", note: "A row, a busy button, a whole window.", on: ["canvas", "sheet", "overlay"], render: WhereItSits },
  ],
};

export default show;
