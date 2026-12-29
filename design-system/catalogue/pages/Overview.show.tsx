import { ApprovalCard, Button, EntryChip, FormField, IconButton, ListRow, PasswordInput, SearchInput, SegmentedControl, Select, StatusDot, StatusText, Switch, Tag, TextInput, TrayCard, type EntryChipType } from "../..";
import { DIALOG_PANEL, DialogBody, DialogContext, DialogFooter, DialogHeader } from "../../components/Dialog/DialogParts";
import type { Show } from "../show";

const noop = () => {};

const RECENT: readonly { name: string; when: string; type: EntryChipType }[] = [
  { name: "web-01", when: "Now", type: "ssh" },
  { name: "DC-01", when: "52m ago", type: "rdp" },
  { name: "Grafana", when: "3h ago", type: "web" },
  { name: "Build Mac", when: "Yesterday", type: "vnc" },
];

function Recent() {
  return (
    <TrayCard title="Recently connected" actions={<IconButton size="sm" icon="ellipsis" label="More" />}>
      {RECENT.map(({ name, when, type }) => (
        <ListRow
          key={name}
          size="lg"
          leading={<EntryChip type={type} />}
          meta={
            <>
              {when === "Now" && <StatusDot state="connected" />}
              {when}
            </>
          }
          onClick={noop}
        >
          {name}
        </ListRow>
      ))}
    </TrayCard>
  );
}

function Approval() {
  return (
    <ApprovalCard
      title="Run a command?"
      meta="Waiting for your OK"
      code="psql acme -c 'create index concurrently on orders (customer_id)'"
      reason="This chat is in Ask for changes, so changes need your OK."
      actions={
        <>
          <Button size="sm" variant="primary">Allow once</Button>
          <Button size="sm">This asset</Button>
          <Button size="sm">Deny</Button>
        </>
      }
    />
  );
}

function Form() {
  return (
    <DialogContext.Provider value={{ titleId: "overview-dialog", title: "New SSH entry", hideClose: false, onClose: noop }}>
      <div className={DIALOG_PANEL}>
        <DialogHeader />
        <DialogBody>
          <FormField label="Name" required>
            <TextInput defaultValue="web-01" />
          </FormField>
          <div className="grid grid-cols-[1fr_5rem] gap-3">
            <FormField label="Host">
              <TextInput placeholder="192.168.1.1" />
            </FormField>
            <FormField label="Port">
              <TextInput defaultValue="22" />
            </FormField>
          </div>
          <FormField label="Password">
            <PasswordInput defaultValue="correct horse" />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button>Cancel</Button>
          <Button variant="primary">Create</Button>
        </DialogFooter>
      </div>
    </DialogContext.Provider>
  );
}

function Controls() {
  return (
    <TrayCard title="Chats" inset="text">
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <SearchInput aria-label="Search chats" placeholder="Search chats" value="" onChange={noop} />
          <Button variant="primary" icon="compose">New chat</Button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <SegmentedControl
            aria-label="Show"
            value="all"
            onChange={noop}
            options={[
              { value: "all", label: "All chats" },
              { value: "waiting", label: "Needs you" },
            ]}
          />
          <Select aria-label="Vault" width="sm">
            <option>All open vaults</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <StatusText dot="connected">Connected</StatusText>
          <StatusText tone="warning" icon="hand">Needs you</StatusText>
          <Tag tone="info">Pro and Team</Tag>
          <label className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap text-body text-ink-secondary">
            Use memory
            <Switch label="Use memory" checked onChange={noop} />
          </label>
        </div>
      </div>
    </TrayCard>
  );
}

function Together() {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 items-start gap-5 @min-[56rem]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          <Recent />
          <Controls />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          {/* A dialog always lies on its scrim, which also keeps its shadow off the cards beside it. */}
          <div className="overflow-clip rounded-lg bg-(--c-scrim) p-8">
            <Form />
          </div>
          <Approval />
        </div>
      </div>
    </div>
  );
}

const show: Show = {
  group: "Foundations",
  summary: "Thin lines, small steps of gray, one strong blue. Depth comes from the tray card: a quiet gray tray that holds a title, with a crisp sheet on top that holds the content.",
  examples: [{ title: "Together", note: "Made of the parts in the list on the left, nothing else.", bare: true, render: Together }],
};

export default show;
