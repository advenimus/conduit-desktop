import { Labeled, type Show } from "../../catalogue/show";
import { BusyState } from "../BusyState/BusyState";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";
import { IconButton } from "../IconButton/IconButton";
import { ReadOutCode } from "./ReadOutCode";

const SAFETY_NUMBER = "7K3M 9QXD 4TRN 2WHB 8FVC";
const PASSPHRASE = ["K7QM", "3XTD", "9RWN", "4HBV", "8CFJ", "2PYS", "6GZE"];

const copy = <IconButton size="sm" icon="copy" label="Copy safety number" />;

function Kinds() {
  return (
    <div className="flex w-[368px] flex-col gap-5">
      <Labeled label="Alone">
        <ReadOutCode>K7QM 3XTD 9RWN</ReadOutCode>
      </Labeled>
      <Labeled label="With an action">
        <ReadOutCode action={copy}>K7QM 3XTD 9RWN</ReadOutCode>
      </Labeled>
      <Labeled label="Two lines">
        <ReadOutCode action={copy}>{SAFETY_NUMBER}</ReadOutCode>
      </Labeled>
      <Labeled label="Four groups to a line">
        <ReadOutCode>
          <span className="mx-auto grid w-max grid-cols-4 gap-x-4 gap-y-2">
            {PASSPHRASE.map((group) => (
              <span key={group}>{group}</span>
            ))}
          </span>
        </ReadOutCode>
      </Labeled>
    </div>
  );
}

function Compare() {
  return (
    <div className="flex w-[368px] flex-col gap-3 text-body text-ink-secondary">
      <p>Is this the safety number of your other device? Use the key only if it is the same.</p>
      <ReadOutCode action={copy}>{SAFETY_NUMBER}</ReadOutCode>
      <p className="text-meta text-ink-muted">No number there? Update Conduit on that device and look again.</p>
    </div>
  );
}

function Waiting() {
  return (
    <div className="w-[368px]">
      <BusyState
        text="Waiting for approval..."
        description="Open Conduit on your other device and type this code"
        action={
          <div className="flex flex-col items-center gap-4">
            <ReadOutCode>K7QM 3XTD 9RWN</ReadOutCode>
            <Button>Cancel</Button>
          </div>
        }
      />
    </div>
  );
}

function Saving() {
  return (
    <div className="flex w-[368px] flex-col gap-3 text-body text-ink-secondary">
      <p>You need it to open team vaults on a new device, and it cannot be recovered if lost.</p>
      <ReadOutCode>{PASSPHRASE.join(" ")}</ReadOutCode>
      <Checkbox checked={false} onChange={() => {}}>
        I saved my recovery passphrase somewhere safe
      </Checkbox>
    </div>
  );
}

const show: Show = {
  group: "Content",
  summary: "A code a person reads out, compares or types on another screen.",
  examples: [
    { title: "Kinds", on: ["sheet", "overlay"], render: Kinds },
    { title: "To compare", on: "overlay", render: Compare },
    { title: "To type on another device", on: "overlay", render: Waiting },
    { title: "To save", on: "overlay", render: Saving },
  ],
};

export default show;
