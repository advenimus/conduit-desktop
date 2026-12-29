import { useState } from "react";
import { Force, Labeled, Row, type Show } from "../../catalogue/show";
import { SegmentedControl } from "./SegmentedControl";

const ANSWERS = [
  { value: "all", label: "All" },
  { value: "changes", label: "Changes" },
  { value: "denied", label: "Denied" },
] as const;

const ON_SECOND = "[role=radio]:nth-of-type(2)";

function States() {
  const [shown, setShown] = useState<string>("all");
  const still = (name: string) => <SegmentedControl aria-label={name} value="all" onChange={() => {}} options={ANSWERS} />;
  return (
    <Row className="items-start gap-x-8 gap-y-4">
      <Labeled label="Rest">
        <SegmentedControl aria-label="Show" value={shown} onChange={setShown} options={ANSWERS} />
      </Labeled>
      <Labeled label="Hover">
        <Force states={["hover"]} on={ON_SECOND}>
          {still("Hover")}
        </Force>
      </Labeled>
      <Labeled label="Pressed">
        <Force states={["hover", "active"]} on={ON_SECOND}>
          {still("Pressed")}
        </Force>
      </Labeled>
      <Labeled label="Focus">
        <Force states={["focus"]} on="[role=radio]">
          {still("Focus")}
        </Force>
      </Labeled>
      <Labeled label="One answer is off">
        <SegmentedControl
          aria-label="Key size"
          value="2048"
          onChange={() => {}}
          options={[
            { value: "2048", label: "2048" },
            { value: "3072", label: "3072" },
            { value: "4096", label: "4096", disabled: true },
          ]}
        />
      </Labeled>
    </Row>
  );
}

function Forms() {
  const [mode, setMode] = useState("system");
  const [type, setType] = useState("ssh");
  const [view, setView] = useState("chats");
  return (
    <Row className="items-start gap-x-8 gap-y-4">
      <Labeled label="In a setting">
        <SegmentedControl
          aria-label="Mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            { value: "system", label: "System" },
          ]}
        />
      </Labeled>
      <Labeled label="With drawings">
        <SegmentedControl
          aria-label="Connection type"
          value={type}
          onChange={setType}
          options={[
            { value: "ssh", label: "SSH", icon: "terminal" },
            { value: "rdp", label: "RDP", icon: "desktop" },
            { value: "web", label: "Web", icon: "globe" },
          ]}
        />
      </Labeled>
      <Labeled label="Across a side pane" className="w-60">
        <SegmentedControl
          aria-label="Show in this panel"
          value={view}
          onChange={setView}
          className="w-full [&>button]:flex-1"
          options={[
            { value: "chats", label: "Chats" },
            { value: "vaults", label: "Vaults" },
          ]}
        />
      </Labeled>
      <Labeled label="Across a dialog, long words" className="w-[400px]">
        <SegmentedControl
          aria-label="Password style"
          value="passphrase"
          onChange={() => {}}
          className="w-full [&>button]:flex-1"
          options={[
            { value: "default", label: "Default" },
            { value: "passphrase", label: "Passphrase" },
            { value: "pronounceable", label: "Pronounceable" },
          ]}
        />
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Choices",
  summary: "One of two to four short answers that change the view at once.",
  examples: [
    { title: "States", note: "The chosen answer has its own box with a line. The others are plain words.", on: ["sheet", "canvas", "overlay"], render: States },
    { title: "Sizes and places", on: "overlay", render: Forms },
  ],
};

export default show;
