import { useState } from "react";
import { Column, Force, Labeled, Matrix, type Show } from "../../catalogue/show";
import { CountBadge } from "../Tag/Tag";
import { type TabItem, TabPanel, Tabs, type TabsVariant } from "./Tabs";

const STATES = ["Rest", "Hover", "Pressed", "Focus", "Disabled"] as const;
type State = (typeof STATES)[number];
const FORCE = { Rest: [], Hover: ["hover"], Pressed: ["active"], Focus: ["focus"], Disabled: [] } as const;

function State({ variant, selected, state }: { variant: TabsVariant; selected: boolean; state: State }) {
  const items: ReadonlyArray<TabItem> = [{ value: "notes", label: "Notes", icon: "fileText", disabled: state === "Disabled" }];
  return (
    <Force states={FORCE[state]} on="[role=tab]">
      <Tabs aria-label={`${variant} ${state}`} variant={variant} value={selected ? "notes" : ""} onChange={() => {}} items={items} />
    </Force>
  );
}

function States() {
  return (
    <Matrix rows={["Panel", "Panel, chosen", "Underline", "Underline, chosen"] as const} columns={STATES}>
      {(row, state) => <State variant={row.startsWith("Panel") ? "panel" : "underline"} selected={row.endsWith("chosen")} state={state} />}
    </Matrix>
  );
}

const ABOUT = [
  { value: "knowledge", label: "Knowledge", icon: "notes" },
  { value: "notes", label: "Notes", icon: "fileText" },
] as const;

function EntryPage() {
  const [tab, setTab] = useState<"knowledge" | "notes">("knowledge");
  return (
    <div className="w-full max-w-content">
      <Tabs aria-label="About web-01" idBase="show-about" variant="underline" value={tab} onChange={setTab} items={ABOUT} className="px-6" />
      <TabPanel idBase="show-about" value={tab} className="px-6 py-4 text-body text-ink-muted">
        {tab === "knowledge" ? "No articles yet" : "No notes yet"}
      </TabPanel>
    </div>
  );
}

function ChatList() {
  const [view, setView] = useState("all");
  const items = [
    { value: "all", label: "All chats" },
    {
      value: "needs_you",
      label: (
        <span className="flex items-center gap-1.5">
          Needs you
          <CountBadge tone="warning" count={1} max={99} />
        </span>
      ),
    },
  ];
  return (
    <div className="w-64">
      <Tabs aria-label="Chat list view" items={items} value={view} onChange={setView} />
    </div>
  );
}

function Editor() {
  const [tab, setTab] = useState("edit");
  return (
    <div className="w-full max-w-content">
      <Tabs
        aria-label="Editor"
        idBase="show-editor"
        value={tab}
        onChange={setTab}
        className="border-b border-hairline"
        items={[
          { value: "edit", label: "Edit", icon: "pencil" },
          { value: "preview", label: "Preview", icon: "eye" },
        ]}
      />
      <TabPanel idBase="show-editor" value={tab} className="px-2 py-3 text-body text-ink-secondary">
        The {tab} view
      </TabPanel>
    </div>
  );
}

function LongWords() {
  return (
    <Column>
      <Labeled label="Long names">
        <Tabs
          aria-label="Long names"
          variant="underline"
          value="runbooks"
          onChange={() => {}}
          items={[
            { value: "runbooks", label: "Runbooks and restart steps", icon: "notes" },
            { value: "history", label: "Connection history from this device" },
          ]}
        />
      </Labeled>
    </Column>
  );
}

const show: Show = {
  group: "Navigation",
  summary: "Switches between views of the same thing, inside a page or a pane.",
  examples: [
    { title: "States", render: States },
    { title: "In an entry's page", note: "The line under the chosen tab is ink, not blue.", render: EntryPage },
    { title: "Over the chat list", on: "canvas", render: ChatList },
    { title: "Over an editor", render: Editor },
    { title: "Long words", render: LongWords },
  ],
};

export default show;
