import { useState } from "react";
import { Force, Labeled, Matrix, Row, type Show } from "../../catalogue/show";
import { type NavEntry, NavList } from "./NavList";

const STATES = ["Rest", "Hover", "Pressed", "Focus"] as const;
const FORCE = { Rest: [], Hover: ["hover"], Pressed: ["active"], Focus: ["focus"] } as const;

function States() {
  return (
    <Matrix rows={["Page", "Current page"] as const} columns={STATES}>
      {(row, state) => (
        <Force states={FORCE[state]} on="button">
          <NavList
            aria-label={`${row} ${state}`}
            items={[{ id: "appearance", label: "Appearance", icon: "palette" }]}
            value={row === "Current page" ? "appearance" : ""}
            onChange={() => {}}
            className="w-40"
          />
        </Force>
      )}
    </Matrix>
  );
}

const SETTINGS: readonly NavEntry[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "appearance", label: "Appearance", icon: "palette" },
  { id: "chats", label: "Chats and agents", icon: "message" },
  {
    kind: "group",
    id: "vaults",
    label: "Vaults",
    icon: "lock",
    defaultExpanded: true,
    children: [
      { id: "vaults/security", label: "Security", icon: "fingerprint" },
      { id: "vaults/backup", label: "Backup", icon: "floppy" },
    ],
  },
  {
    kind: "group",
    id: "sessions",
    label: "Sessions",
    icon: "plug",
    children: [{ id: "sessions/ssh", label: "SSH", icon: "key" }],
  },
  { id: "account", label: "Account", icon: "user" },
];

function Settings() {
  const [page, setPage] = useState("appearance");
  const [closed, setClosed] = useState("sessions/ssh");
  return (
    <Row className="items-start gap-8">
      <NavList aria-label="Settings" items={SETTINGS} value={page} onChange={setPage} className="w-52 border-r border-hairline p-2" />
      <Labeled label="A closed group holding the current page">
        <NavList aria-label="Closed group" items={SETTINGS.slice(4)} value={closed} onChange={setClosed} className="w-52" />
      </Labeled>
    </Row>
  );
}

const ENTRY: readonly NavEntry[] = [
  { kind: "label", id: "connection", label: "Connection" },
  { id: "general", label: "General", icon: "settings" },
  { id: "credentials", label: "Credentials", icon: "key" },
  { kind: "label", id: "more", label: "More" },
  { id: "information", label: "Information", icon: "infoCircle" },
  { id: "long", label: "Gateway and certificate trust for this computer", icon: "shield" },
];

function EntryDialog() {
  const [page, setPage] = useState("general");
  return <NavList aria-label="Entry" items={ENTRY} value={page} onChange={setPage} className="w-44 border-r border-hairline p-2" />;
}

const show: Show = {
  group: "Navigation",
  summary: "The pages of Settings or of a long dialog, down its left side.",
  examples: [
    { title: "States", on: "overlay", render: States },
    { title: "In Settings", note: "Groups open and close. The current page is filled and heavier.", on: "overlay", render: Settings },
    { title: "In the entry dialog", note: "Labels, and a long name that is cut off.", on: "overlay", render: EntryDialog },
  ],
};

export default show;
