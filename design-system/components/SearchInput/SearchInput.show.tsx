import { useState } from "react";
import { Force, Labeled, forced, type Show } from "../../catalogue/show";
import { Select } from "../Select/Select";
import { SearchInput } from "./SearchInput";

function Box({ label, start = "", disabled, ...state }: { label: string; start?: string; disabled?: boolean; "data-force"?: string }) {
  const [query, setQuery] = useState(start);
  return <SearchInput aria-label={label} placeholder={label} value={query} onChange={setQuery} disabled={disabled} {...state} />;
}

function States() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 gap-5">
      <Labeled label="Empty">
        <Box label="Search chats" />
      </Labeled>
      <Labeled label="With words">
        <Box label="Search entries" start="web" />
      </Labeled>
      <Labeled label="Focus">
        <Box label="Search knowledge" start="nginx" {...forced("focus")} />
      </Labeled>
      <Labeled label="Clear under the pointer">
        <Force states={["hover"]} on="button">
          <Box label="Search icons" start="server" />
        </Force>
      </Labeled>
      <Labeled label="Long words">
        <Box label="Search agent activity" start="restart the accounting team's print server after the certificate change" />
      </Labeled>
      <Labeled label="Disabled">
        <Box label="Search this folder" start="web" disabled />
      </Labeled>
    </div>
  );
}

function SidePane() {
  return (
    <div className="flex w-[17rem] flex-col gap-2">
      <Box label="Search chats" />
      <Box label="Search all open vaults" start="db" />
    </div>
  );
}

function BesideSort() {
  return (
    <div className="flex w-full max-w-content items-center gap-3">
      <div className="min-w-0 flex-1">
        <Box label="Search this folder" />
      </div>
      <span className="whitespace-nowrap text-body text-ink-muted">Sort by</span>
      <Select aria-label="Sort by" width="sm">
        <option>Name</option>
        <option>Last used</option>
      </Select>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "Narrows a list while the person types.",
  examples: [
    { title: "States", on: ["sheet", "overlay"], render: States },
    { title: "Above a side pane's list", on: ["canvas", "tray"], render: SidePane },
    { title: "Beside a sort", render: BesideSort },
  ],
};

export default show;
