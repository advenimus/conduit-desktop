import type { EntryType } from "../../types/entry";
import type { CredentialType } from "../../types/credential";
import type { EntryTabId } from "./entryDialogTabs";
import { getTabCategories } from "./entryDialogTabs";
import { NavList, type NavEntry } from "@conduit/design-system";

interface EntryDialogSidebarProps {
  entryType: EntryType;
  activeTab: EntryTabId;
  onTabChange: (tab: EntryTabId) => void;
  credentialType?: CredentialType | null;
}

export default function EntryDialogSidebar({ entryType, activeTab, onTabChange, credentialType }: EntryDialogSidebarProps) {
  const categories = getTabCategories(entryType, credentialType);
  // A lone group label names nothing; labels appear only when there are groups to tell apart.
  const showLabels = categories.length > 1;
  const items: NavEntry[] = categories.flatMap((category) => [
    ...(showLabels ? [{ kind: "label" as const, id: `label-${category.label}`, label: category.label }] : []),
    ...category.tabs.map(({ id, label: tabLabel, icon }) => ({ id, label: tabLabel, icon })),
  ]);

  return (
    <div className="flex w-44 shrink-0 flex-col border-r border-hairline">
      <NavList
        items={items}
        value={activeTab}
        onChange={(id) => onTabChange(id as EntryTabId)}
        className="flex-1 overflow-y-auto p-2"
      />
    </div>
  );
}
