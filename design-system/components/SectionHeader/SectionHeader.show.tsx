import { Column, type Show } from "../../catalogue/show";
import { TerminalIcon } from "../../icons";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { ListRow } from "../ListRow/ListRow";
import { Tray, TraySheet } from "../TrayCard/TrayCard";
import { SectionHeader } from "./SectionHeader";

function Headers() {
  return (
    <Column className="max-w-lg gap-6">
      <SectionHeader title="Recently connected" />
      <SectionHeader title="Needs you" actions={<IconButton size="sm" icon="ellipsis" label="More" />} />
      <SectionHeader title="Team admins not in this vault" actions={<Button size="sm">Add as admin</Button>} />
      <SectionHeader title="Recent connections" description="From this device only" />
      <SectionHeader title="Paired phones" count={12} actions={<Button size="sm">Pair a phone</Button>} />
      <SectionHeader
        title="Needs review (2)"
        description="Agent edits you have not seen, and articles flagged as out of date. Open one to keep it, change it or remove it."
      />
    </Column>
  );
}

function OverRows() {
  return (
    <div className="w-64">
      <SectionHeader on="rows" title="Opened by you" count={2} spacing="none" className="mt-3" />
      <ListRow leading={<TerminalIcon size={16} className="text-entry-ssh" />} onClick={() => {}}>
        web-01
      </ListRow>
      <ListRow leading={<TerminalIcon size={16} className="text-entry-ssh" />} onClick={() => {}}>
        db-01
      </ListRow>
    </div>
  );
}

function OnTrays() {
  return (
    <Column className="max-w-lg gap-6">
      <Tray>
        <SectionHeader on="tray" title="Recent connections" description="From this device only" />
        <TraySheet>
          <ListRow leading="circleCheck" meta="Mar 14, 7:23 AM">
            Connected
          </ListRow>
        </TraySheet>
      </Tray>
      <Tray>
        <SectionHeader
          on="tray"
          title="Paired phones"
          description="These phones can read your chats and answer your agent while this computer is on and Conduit is running. Remove a phone here when you no longer use it."
          actions={<Button size="sm">Pair a phone</Button>}
        />
        <TraySheet>
          <ListRow leading="deviceMobile" meta="Paired Mar 2">
            Alex's iPhone
          </ListRow>
        </TraySheet>
      </Tray>
    </Column>
  );
}

const show: Show = {
  group: "Content",
  summary: "The quiet title over a list or a group of settings.",
  examples: [
    { title: "Alone, with an action, with a line", on: ["sheet", "canvas"], render: Headers },
    { title: "Over rows in the chat list", note: "It starts and ends where the rows do, and says how many they are.", on: "canvas", render: OverRows },
    { title: "As the head of a tray card", note: "The sentence is always read whole. TrayHead would cut it at one line.", on: ["overlay", "sheet"], render: OnTrays },
  ],
};

export default show;
