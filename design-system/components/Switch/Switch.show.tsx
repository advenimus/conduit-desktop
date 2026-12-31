import { useState } from "react";
import { forced, Matrix, Row, type Show, type StateProps } from "../../catalogue/show";
import { SettingsRow } from "../SettingsRow/SettingsRow";
import { Switch, type SwitchProps } from "./Switch";

const STATES: Readonly<Record<string, StateProps<SwitchProps>>> = {
  Rest: {},
  Hover: forced("hover"),
  Pressed: forced("hover", "active"),
  Focus: forced("focus"),
  Disabled: { disabled: true },
};

function States() {
  return (
    <Matrix rows={["Off", "On"]} columns={Object.keys(STATES)}>
      {(row, column) => <Switch checked={row === "On"} onChange={() => {}} label={`${row}, ${column}`} {...STATES[column]} />}
    </Matrix>
  );
}

function Surfaces() {
  return (
    <Row>
      <Switch checked onChange={() => {}} label="On" />
      <Switch checked={false} onChange={() => {}} label="Off" />
    </Row>
  );
}

function InSettings() {
  const [blink, setBlink] = useState(true);
  const [clipboard, setClipboard] = useState(false);
  return (
    <div className="w-full max-w-[560px]">
      <SettingsRow title="Cursor blink" description="The cursor blinks in terminals" toggle={<Switch checked={blink} onChange={setBlink} />} />
      <SettingsRow title="Clipboard" description="Copy and paste between this computer and the remote one" toggle={<Switch checked={clipboard} onChange={setClipboard} />} />
      <SettingsRow title="Cloud backup" description="Part of a paid plan" toggle={<Switch checked={false} onChange={() => {}} disabled />} />
    </div>
  );
}

const show: Show = {
  group: "Choices",
  summary: "Turns something on or off at once, with nothing to save.",
  examples: [
    { title: "States", note: "Off is a hollow track with a small dot. On is a filled track with a large one.", on: "overlay", render: States },
    { title: "Where it sits", on: ["canvas", "sheet", "overlay"], render: Surfaces },
    { title: "In Settings", on: "overlay", render: InSettings },
  ],
};

export default show;
