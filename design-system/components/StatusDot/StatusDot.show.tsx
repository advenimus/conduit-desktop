import { Labeled, Row, type Show } from "../../catalogue/show";
import { StatusDot, type StatusDotState, StatusText } from "./StatusDot";

const STATES: readonly StatusDotState[] = ["connected", "connecting", "disconnected", "idle"];

function Dots() {
  return (
    <Row className="gap-8">
      {STATES.map((state) => (
        <Labeled key={state} label={state}>
          <StatusDot state={state} />
        </Labeled>
      ))}
    </Row>
  );
}

function Words() {
  return (
    <Row className="gap-6">
      <StatusText dot="connected">Connected</StatusText>
      <StatusText tone="warning" icon="hand">
        Needs you
      </StatusText>
      <StatusText icon="pauseCircle">Paused</StatusText>
      <StatusText tone="danger" icon="circleX">
        Failed
      </StatusText>
      <StatusText tone="success" icon="check">
        Done
      </StatusText>
      <StatusText spinner>Running</StatusText>
    </Row>
  );
}

const show: Show = {
  group: "Status",
  summary: "How a session is doing: a dot, or a mark with a word.",
  examples: [
    { title: "Dots", on: ["sheet", "canvas"], render: Dots },
    { title: "With a word", on: ["sheet", "canvas"], render: Words },
  ],
};

export default show;
