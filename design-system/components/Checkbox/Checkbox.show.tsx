import { useState } from "react";
import { Force, forced, Matrix, type Show, type StateProps } from "../../catalogue/show";
import { Checkbox, type CheckboxProps } from "./Checkbox";

const noop = () => {};

const STATES: Readonly<Record<string, StateProps<CheckboxProps>>> = {
  Rest: {},
  Hover: forced("hover"),
  Pressed: forced("hover", "active"),
  Focus: forced("focus"),
  Disabled: { disabled: true },
};

function States() {
  return (
    <Matrix rows={["Off", "On"]} columns={Object.keys(STATES)}>
      {(row, column) => (
        <Checkbox checked={row === "On"} onChange={noop} {...STATES[column]}>
          Include logs
        </Checkbox>
      )}
    </Matrix>
  );
}

function Surfaces() {
  return (
    <div className="flex flex-col gap-3">
      <Checkbox checked onChange={noop}>Include logs</Checkbox>
      <Checkbox checked={false} onChange={noop}>Include logs</Checkbox>
    </div>
  );
}

function WithMore() {
  const [erase, setErase] = useState(false);
  const [remember, setRemember] = useState(true);
  const [startup, setStartup] = useState(false);
  return (
    <div className="flex w-80 flex-col gap-3">
      <Checkbox checked={remember} onChange={setRemember}>
        Remember this computer
      </Checkbox>
      <Checkbox checked={startup} onChange={setStartup} description="Opens this vault when Conduit starts, without the password.">
        Unlock automatically at startup
      </Checkbox>
      <Checkbox checked={erase} onChange={setErase} description="Recommended if your old password may have leaked">
        Also erase deleted entries
      </Checkbox>
      <Checkbox checked onChange={noop} description="Saves the password you enter now, and asks for it less often on this computer.">
        Keep using this password on this computer, even after it was changed on another one
      </Checkbox>
    </div>
  );
}

function Several() {
  const [kinds, setKinds] = useState({ upper: true, lower: true, numbers: true, special: false });
  const set = (key: keyof typeof kinds) => (on: boolean) => setKinds((prev) => ({ ...prev, [key]: on }));
  return (
    <div className="grid w-[360px] grid-cols-2 gap-2">
      <Checkbox checked={kinds.upper} onChange={set("upper")}>Uppercase (A-Z)</Checkbox>
      <Checkbox checked={kinds.lower} onChange={set("lower")}>Lowercase (a-z)</Checkbox>
      <Checkbox checked={kinds.numbers} onChange={set("numbers")}>Numbers (0-9)</Checkbox>
      <Checkbox checked={kinds.special} onChange={set("special")}>Special (!@#$...)</Checkbox>
    </div>
  );
}

function OnASelectedRow() {
  return (
    <div data-selected="" className="w-64 rounded-md bg-selected px-2 py-1">
      <Force states={["hover"]} on="input">
        <Checkbox checked={false} onChange={noop} description="Pointer on the box">
          web-01
        </Checkbox>
      </Force>
    </div>
  );
}

const show: Show = {
  group: "Choices",
  summary: "A yes or no that counts once the form is saved.",
  examples: [
    { title: "States", note: "The check mark says on, not only the fill.", on: "overlay", render: States },
    { title: "Where it sits", on: ["canvas", "sheet", "overlay"], render: Surfaces },
    { title: "With a second line", note: "The box stays level with the first line of words.", on: "overlay", render: WithMore },
    { title: "Several of a kind", on: "overlay", render: Several },
    { title: "On a selected row", note: "The box's line gets stronger by itself.", render: OnASelectedRow },
  ],
};

export default show;
