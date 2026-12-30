import { useState, type ReactNode } from "react";
import { forced, Labeled, Row, type Show, type StateProps } from "../../catalogue/show";
import { KeyIcon, SearchIcon } from "../../icons";
import { FormField } from "../FormField/FormField";
import { IconButton } from "../IconButton/IconButton";
import { Select } from "../Select/Select";
import { IconSlot } from "../shared/IconSlot";
import { TextInput, type TextInputProps } from "./TextInput";

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid w-full grid-cols-3 gap-x-5 gap-y-4">{children}</div>;
}

function States() {
  return (
    <Grid>
      <Labeled label="Empty">
        <TextInput aria-label="Empty" placeholder="192.168.1.1" />
      </Labeled>
      <Labeled label="Filled">
        <TextInput aria-label="Filled" defaultValue="web-01.acme.example" />
      </Labeled>
      <Labeled label="Focus">
        <TextInput aria-label="Focus" defaultValue="web-01.acme.example" {...forced("focus")} />
      </Labeled>
      <Labeled label="Invalid">
        <TextInput aria-label="Invalid" invalid defaultValue="web 01" />
      </Labeled>
      <Labeled label="Invalid, while it is being fixed">
        <TextInput aria-label="Invalid with focus" invalid defaultValue="web 01" {...forced("focus")} />
      </Labeled>
      <Labeled label="Disabled">
        <TextInput aria-label="Disabled" disabled defaultValue="Managed by your team" />
      </Labeled>
    </Grid>
  );
}

function Slots() {
  const [name, setName] = useState("deploy");
  return (
    <Grid>
      <Labeled label="A drawing first">
        <TextInput aria-label="Filter" placeholder="Filter by name" leading={<SearchIcon size={16} />} />
      </Labeled>
      <Labeled label="An action last">
        <TextInput aria-label="Username" value={name} onChange={(e) => setName(e.target.value)} trailing={<IconButton size="sm" icon="copy" label="Copy username" />} />
      </Labeled>
      <Labeled label="Both, with long words">
        <TextInput
          aria-label="Key file"
          defaultValue="/Users/me/Documents/keys/production/web-01/id_ed25519"
          leading={<KeyIcon size={16} />}
          trailing={<IconButton size="sm" icon="folderOpen" label="Choose a file" />}
        />
      </Labeled>
      <Labeled label="A time, with its clock">
        <TextInput aria-label="Time" type="time" defaultValue="09:00" />
      </Labeled>
      <Labeled label="Beside a Select">
        <Select aria-label="Repeats">
          <option>Every day</option>
        </Select>
      </Labeled>
      <Labeled label="A time that cannot be changed">
        <TextInput aria-label="Fixed time" type="time" disabled defaultValue="14:30" />
      </Labeled>
    </Grid>
  );
}

function Code() {
  return (
    <Grid>
      <Labeled label="A command">
        <TextInput aria-label="Command" mono defaultValue="/usr/bin/htop" />
      </Labeled>
      <Labeled label="An example of one">
        <TextInput aria-label="Arguments" mono placeholder="--sort-key PERCENT_CPU" />
      </Labeled>
      <Labeled label="Longer than the box">
        <TextInput aria-label="Fingerprint" mono readOnly defaultValue="SHA256:Kq2n7cVwJm5sT0xR8bZ4yHfLp1uD6eGaXo9iNtQvWjM" />
      </Labeled>
    </Grid>
  );
}

const SMALL: Readonly<Record<string, StateProps<TextInputProps>>> = {
  Rest: {},
  Focus: forced("focus"),
  Invalid: { invalid: true },
  Disabled: { disabled: true },
};

function Small() {
  return (
    <div className="flex w-full flex-col gap-5">
      <div className="grid grid-cols-4 gap-x-5">
        {Object.entries(SMALL).map(([state, props]) => (
          <Labeled key={state} label={state}>
            <TextInput aria-label={state} size="sm" defaultValue="web-01" {...props} />
          </Labeled>
        ))}
      </div>
      <Row className="items-start gap-10">
        <Labeled label="Renaming a tab, 28px high">
          <div className="flex h-7 w-50 items-center gap-1.5 rounded-chip bg-well pr-0.5 pl-2">
            <IconSlot icon="terminal" className="shrink-0 text-entry-ssh" />
            <TextInput aria-label="Tab name" size="sm" defaultValue="web-01, nightly deploy" {...forced("focus")} />
            <IconButton size="sm" icon="close" label="Close web-01" />
          </div>
        </Labeled>
        <Labeled label="With a drawing and an action" className="w-60">
          <TextInput aria-label="Filter" size="sm" defaultValue="web" leading={<SearchIcon size={16} />} trailing={<IconButton size="sm" icon="close" label="Clear" />} />
        </Labeled>
      </Row>
    </div>
  );
}

function Large() {
  const [shown, setShown] = useState(true);
  const actions = [
    <IconButton key="show" size="sm" icon={shown ? "eyeOff" : "eye"} label={shown ? "Hide" : "Show"} onClick={() => setShown(!shown)} />,
    <IconButton key="again" size="sm" icon="refresh" label="Regenerate" />,
    <IconButton key="copy" size="sm" icon="copy" label="Copy" />,
  ];
  return (
    <div className="flex w-[480px] flex-col gap-4">
      <FormField label="Generated password">
        <TextInput size="lg" mono readOnly type={shown ? "text" : "password"} value="xK7#mQ2vR9!tLw4Z" trailing={actions} />
      </FormField>
      <Labeled label="Longer than the box">
        <TextInput aria-label="Long password" size="lg" mono readOnly value="correct-Horse-battery-Staple-window-Garden-42-river-Stone" trailing={actions} />
      </Labeled>
      <Labeled label="Focus, with two actions">
        <TextInput aria-label="Focus" size="lg" mono readOnly value="xK7#mQ2vR9!tLw4Z" trailing={actions.slice(1)} {...forced("focus")} />
      </Labeled>
      <Labeled label="The normal size keeps the same room">
        <TextInput aria-label="Normal size" mono readOnly value="correct-Horse-battery-Staple-window-Garden-42-river-Stone-lamp" trailing={actions} />
      </Labeled>
    </div>
  );
}

function InAForm() {
  return (
    <div className="flex w-[400px] flex-col gap-4">
      <FormField label="Name" required>
        <TextInput placeholder="Production server" />
      </FormField>
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <FormField label="Host" error="A host name has no spaces">
          <TextInput defaultValue="web 01" />
        </FormField>
        <FormField label="Port">
          <TextInput defaultValue="22" inputMode="numeric" />
        </FormField>
      </div>
      <FormField label="Start in" description="The folder a new terminal opens in">
        <TextInput placeholder="/var/www" />
      </FormField>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "One line of text a person types: a name, a host, a port.",
  examples: [
    { title: "States", render: States },
    { title: "Drawings and actions inside", render: Slots },
    { title: "Code", note: "mono, for what is typed or pasted as code.", render: Code },
    { title: "Small", note: "For a name changed in place, in a tab or a row. A form keeps the 32px one.", render: Small },
    { title: "Large, with its actions", note: "For the one value a dialog is about. trailing takes up to three small buttons as a list.", on: "overlay", render: Large },
    { title: "In a dialog's form", note: "FormField brings the label, the help and the error.", on: "overlay", render: InAForm },
    {
      title: "Where it sits",
      on: ["canvas", "sheet", "well"],
      render: () => (
        <Row>
          <TextInput aria-label="Host" placeholder="192.168.1.1" />
        </Row>
      ),
    },
  ],
};

export default show;
