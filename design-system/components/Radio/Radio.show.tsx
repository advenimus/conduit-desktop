import { useId, useState } from "react";
import { forced, Labeled, Matrix, Row, type Show, type StateProps } from "../../catalogue/show";
import { Radio, RadioGroup, type RadioProps } from "./Radio";

const STATES: Readonly<Record<string, StateProps<RadioProps>>> = {
  Rest: {},
  Hover: forced("hover"),
  Pressed: forced("hover", "active"),
  Focus: forced("focus"),
  Disabled: { disabled: true },
};

function States() {
  // The catalogue can draw this twice, and radios that share a name clear each other.
  const id = useId();
  return (
    <Matrix rows={["Off", "On"]} columns={Object.keys(STATES)}>
      {(row, column) => (
        <Radio name={`${id}-${row}-${column}`} value={column} checked={row === "On"} onChange={() => {}} {...STATES[column]}>
          Current user
        </Radio>
      )}
    </Matrix>
  );
}

function Surfaces() {
  const [user, setUser] = useState("credential");
  return (
    <RadioGroup aria-label="Run as" value={user} onChange={setUser}>
      <Radio value="credential">Credential user</Radio>
      <Radio value="current">Current user</Radio>
    </RadioGroup>
  );
}

function Groups() {
  const [login, setLogin] = useState("saved");
  const [keep, setKeep] = useState("this");
  const [sync, setSync] = useState("both");
  return (
    <Row className="items-start gap-10">
      <Labeled label="Gateway login">
        <RadioGroup aria-label="Gateway login" value={login} onChange={setLogin}>
          <Radio value="typed">Type a login</Radio>
          <Radio value="saved">Use a saved credential</Radio>
          <Radio value="connection">Use the RDP entry's login</Radio>
        </RadioGroup>
      </Labeled>
      <Labeled label="Which password to keep">
        <RadioGroup aria-label="Which password to keep" value={keep} onChange={setKeep}>
          <Radio value="this">The one I use on this device</Radio>
          <Radio value="other">The other device's password</Radio>
        </RadioGroup>
      </Labeled>
      <Labeled label="A long answer wraps" className="w-56">
        <RadioGroup aria-label="When both devices changed an entry" value={sync} onChange={setSync}>
          <Radio value="both">Keep both, and mark the older one as a copy</Radio>
          <Radio value="this">Use this device's version</Radio>
        </RadioGroup>
      </Labeled>
      <Labeled label="The whole group is off">
        <RadioGroup aria-label="Export" value="full" onChange={() => {}} disabled>
          <Radio value="full">Whole vault</Radio>
          <Radio value="folder">Chosen folders</Radio>
        </RadioGroup>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Choices",
  summary: "One of a few answers, all of them in view.",
  examples: [
    { title: "States", note: "A chosen circle is filled and has a dot.", on: "overlay", render: States },
    { title: "Where it sits", on: ["canvas", "sheet", "overlay"], render: Surfaces },
    { title: "Groups", on: "overlay", render: Groups },
  ],
};

export default show;
