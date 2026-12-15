import type { EntryType } from "../../types/entry";
import type { CredentialType } from "../../types/credential";
import type { EntryTabId } from "./entryDialogTabs";
import { getTabCategories } from "./entryDialogTabs";
import { NavList, type NavEntry } from "../ui";

interface EntryDialogSidebarProps {
  entryType: EntryType;
  activeTab: EntryTabId;
  onTabChange: (tab: EntryTabId) => void;
  credentialType?: CredentialType | null;
}

export default function EntryDialogSidebar({ entryType, activeTab, onTabChange, credentialType }: EntryDialogSidebarProps) {
  const items: NavEntry[] = getTabCategories(entryType, credentialType).flatMap((category) => [
    { kind: "label" as const, id: `label-${category.label}`, label: category.label },
    ...category.tabs.map(({ id, label: tabLabel, icon }) => ({ id, label: tabLabel, icon })),
  ]);

  return (
    <div className="flex w-44 shrink-0 flex-col border-r border-divider">
      <NavList
        items={items}
        value={activeTab}
        onChange={(id) => onTabChange(id as EntryTabId)}
        className="flex-1 overflow-y-auto p-2"
      />
    </div>
  );
}
