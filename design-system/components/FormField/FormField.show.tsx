import { useState, type ReactNode } from "react";
import { Labeled, type Show } from "../../catalogue/show";
import { KeyIcon } from "../../icons";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { PasswordInput } from "../PasswordInput/PasswordInput";
import { SearchInput } from "../SearchInput/SearchInput";
import { Select } from "../Select/Select";
import { TextInput } from "../TextInput/TextInput";
import { Textarea } from "../Textarea/Textarea";
import { FormField } from "./FormField";

const gateways = (
  <>
    <option>No gateway</option>
    <option>Office gateway (gw.acme.example)</option>
  </>
);

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid w-full max-w-content grid-cols-2 items-start gap-x-5 gap-y-5">{children}</div>;
}

function States() {
  return (
    <Grid>
      <Labeled label="Label only">
        <FormField label="Host">
          <TextInput placeholder="192.168.1.1" />
        </FormField>
      </Labeled>
      <Labeled label="Required">
        <FormField label="Name" required>
          <TextInput placeholder="Production server" />
        </FormField>
      </Labeled>
      <Labeled label="With a help line">
        <FormField label="Start in" description="The folder a new terminal opens in">
          <TextInput placeholder="/var/www" />
        </FormField>
      </Labeled>
      <Labeled label="With an error">
        <FormField label="Host" error="A host name has no spaces">
          <TextInput defaultValue="web 01" />
        </FormField>
      </Labeled>
      <Labeled label="Help and error together">
        <FormField label="Port" description="SSH usually uses 22" error="Enter a number from 1 to 65535">
          <TextInput inputMode="numeric" defaultValue="70000" />
        </FormField>
      </Labeled>
      <Labeled label="Disabled field">
        <FormField label="Import into" description="Only one vault is open.">
          <Select disabled>
            <option>Acme Infrastructure</option>
          </Select>
        </FormField>
      </Labeled>
    </Grid>
  );
}

function WholeForm() {
  const [query, setQuery] = useState("");
  return (
    <div className="flex w-[440px] flex-col gap-4">
      <FormField label="Name" required>
        <TextInput placeholder="Production server" />
      </FormField>
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <FormField label="Host">
          <TextInput defaultValue="web-01.acme.example" />
        </FormField>
        <FormField label="Port">
          <TextInput defaultValue="22" inputMode="numeric" />
        </FormField>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Username">
          <TextInput defaultValue="deploy" />
        </FormField>
        <FormField label="Password">
          <PasswordInput defaultValue="correct horse" />
        </FormField>
      </div>
      <FormField label="Gateway">
        <Select defaultValue="Office gateway (gw.acme.example)">{gateways}</Select>
      </FormField>
      <FormField label="Key file">
        <TextInput
          placeholder="Choose a private key"
          leading={<KeyIcon size={16} />}
          trailing={<IconButton size="sm" icon="folderOpen" label="Choose a file" />}
        />
      </FormField>
      <FormField label="Linked login" description="Sign in with a login saved in this vault.">
        <SearchInput placeholder="Search logins" value={query} onChange={setQuery} />
      </FormField>
      <FormField label="Notes">
        <Textarea defaultValue="Restart nginx after a certificate change." />
      </FormField>
    </div>
  );
}

function Errors() {
  const [query, setQuery] = useState("root@old-server");
  return (
    <div className="flex w-[440px] flex-col gap-4">
      <FormField label="Name" required error="Enter a name">
        <TextInput placeholder="Production server" />
      </FormField>
      <FormField label="Gateway" error="The gateway this entry used was deleted">
        <Select>{gateways}</Select>
      </FormField>
      <FormField label="Linked login" error="No saved login has this name">
        <SearchInput value={query} onChange={setQuery} />
      </FormField>
      <FormField label="Confirm password" error="Passwords do not match">
        <PasswordInput defaultValue="correct hors" />
      </FormField>
      <FormField label="Instructions" required error="Write what the agent should do">
        <Textarea placeholder="Check the disk space on web-01" />
      </FormField>
    </div>
  );
}

function OneRow() {
  const [query, setQuery] = useState("web");
  return (
    <div className="flex w-full max-w-content items-end gap-3">
      <FormField label="Search this folder" className="min-w-0 flex-1">
        <SearchInput value={query} onChange={setQuery} />
      </FormField>
      <FormField label="Sort by" className="w-40">
        <Select>
          <option>Name</option>
          <option>Last used</option>
        </Select>
      </FormField>
      <FormField label="Port" className="w-24">
        <TextInput defaultValue="22" />
      </FormField>
      <Button variant="primary">Open session</Button>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "Puts a label, a help line and an error around a field.",
  examples: [
    { title: "States", on: "sheet", render: States },
    {
      title: "A whole form",
      note: "Every field starts and ends on the same two lines. One-line fields are 32 high. Words start at the same place, or after a drawing.",
      on: "overlay",
      render: WholeForm,
    },
    { title: "With errors", note: "The words say what is wrong, the edge says where.", on: "overlay", render: Errors },
    { title: "In one row", note: "Fields and a button share one height and one baseline.", render: OneRow },
  ],
};

export default show;
