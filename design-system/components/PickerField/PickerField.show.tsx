import { useRef, useState } from "react";
import { Labeled, Row, forced, type Show } from "../../catalogue/show";
import { EntryChip } from "../EntryChip/EntryChip";
import { FormField } from "../FormField/FormField";
import { Menu, MenuItem } from "../Menu/Menu";
import { PasswordInput } from "../PasswordInput/PasswordInput";
import { Popover } from "../Popover/Popover";
import { Select } from "../Select/Select";
import { SettingsRow } from "../SettingsRow/SettingsRow";
import { TextInput } from "../TextInput/TextInput";
import { PickerField } from "./PickerField";

const login = <EntryChip size="sm" type="credential" />;

function States() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 gap-5">
      <Labeled label="Empty">
        <PickerField placeholder="Choose a credential" />
      </Labeled>
      <Labeled label="With a value">
        <PickerField>Opus, high</PickerField>
      </Labeled>
      <Labeled label="With an entry">
        <PickerField chip={login}>Domain Admin</PickerField>
      </Labeled>
      <Labeled label="Focus">
        <PickerField chip={login} {...forced("focus")}>
          Domain Admin
        </PickerField>
      </Labeled>
      <Labeled label="Invalid">
        <PickerField placeholder="Choose a credential" aria-invalid />
      </Labeled>
      <Labeled label="Invalid, while it is being fixed">
        <PickerField placeholder="Choose a credential" aria-invalid {...forced("focus")} />
      </Labeled>
      <Labeled label="Disabled">
        <PickerField chip={login} disabled>
          Domain Admin
        </PickerField>
      </Labeled>
      <Labeled label="Long words">
        <PickerField chip={login}>Administrator of every server in the old warehouse and its two branch offices</PickerField>
      </Labeled>
    </div>
  );
}

function NextToSelect() {
  return (
    <div className="flex w-full max-w-content flex-col gap-3">
      {(["sm", "md", "lg"] as const).map((width) => (
        <Row key={width}>
          <Select aria-label={`Select, ${width}`} width={width}>
            <option>Default, high</option>
          </Select>
          <PickerField width={width}>Default, high</PickerField>
        </Row>
      ))}
      <div className="flex max-w-[32rem] gap-2">
        <Select aria-label="Vault" width="filter">
          <option>All vaults</option>
        </Select>
        <PickerField width="filter">All agents and people</PickerField>
        <Select aria-label="Kind" width="filter">
          <option>All kinds</option>
        </Select>
        <PickerField width="filter">All providers</PickerField>
      </div>
    </div>
  );
}

const MODELS = ["Default", "Opus", "Sonnet", "Haiku"] as const;

function ModelPicker() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState<string>("Opus");
  return (
    <>
      <PickerField ref={anchor} width="md" aria-label={`New Claude chats: ${model}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {model}
      </PickerField>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} padding={false} placement="bottom-end">
        <Menu aria-label="Model" onClose={() => setOpen(false)} className="w-52">
          {MODELS.map((name) => (
            <MenuItem key={name} role="menuitemradio" checked={name === model} onSelect={() => setModel(name)}>
              {name}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </>
  );
}

function InSettings() {
  return (
    <div className="w-full max-w-content">
      <SettingsRow
        title="Provider"
        control={
          <Select aria-label="Provider for new chats" width="md">
            <option>The last chat's provider</option>
          </Select>
        }
      />
      <SettingsRow title="Claude model and effort" control={<ModelPicker />} />
    </div>
  );
}

function AFile() {
  return (
    <div className="flex w-[480px] flex-col gap-4">
      <FormField label="Export file">
        <PickerField opens="files" placeholder="Choose .conduit-export file..." />
      </FormField>
      <FormField label="Export file, chosen">
        <PickerField opens="files">acme-infrastructure-2026-12-27.conduit-export</PickerField>
      </FormField>
      <FormField label="Export passphrase">
        <PasswordInput placeholder="Enter the passphrase used during export" />
      </FormField>
      <FormField label="While it is read">
        <PickerField opens="files" disabled>
          Parsing...
        </PickerField>
      </FormField>
    </div>
  );
}

function InAForm() {
  return (
    <div className="flex w-[400px] flex-col gap-4">
      <FormField label="Username">
        <TextInput defaultValue="svc-admin" />
      </FormField>
      <FormField label="Saved credential" error="Pick a saved credential for the gateway login.">
        <PickerField placeholder="Choose a credential" />
      </FormField>
      <FormField label="Linked credential">
        <PickerField chip={login}>Domain Admin</PickerField>
      </FormField>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "Looks like a Select, and opens a list of your own or a file window.",
  examples: [
    { title: "States", on: ["sheet", "overlay"], render: States },
    { title: "Beside a Select", note: "Left the Select, right this one. They must look the same.", on: ["sheet", "canvas"], render: NextToSelect },
    { title: "In a settings row", note: "Click the second one.", render: InSettings },
    { title: "A file", note: "opens=\"files\": the system's file window opens, not a list.", on: "overlay", render: AFile },
    { title: "In a form", on: "overlay", render: InAForm },
  ],
};

export default show;
