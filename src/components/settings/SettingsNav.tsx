import { useEffect, useRef } from "react";
import { NavList } from "@conduit/design-system";
import { SETTINGS_NAV } from "./settingsPages";
import type { SettingsTab } from "./SettingsHelpers";

interface SettingsNavProps {
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
}

/** The harness finds the nav by `data-cv-settings-nav` (B2). The line beside it belongs to the page, in SettingsDialog. */
export default function SettingsNav({ activeTab, onTabChange }: SettingsNavProps) {
  const nav = useRef<HTMLElement>(null);

  // In a short window the nav scrolls, and a link can open a page whose row is out of sight.
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
  }, [activeTab]);

  return (
    <NavList
      ref={nav}
      data-cv-settings-nav=""
      items={SETTINGS_NAV}
      value={activeTab}
      onChange={(id) => onTabChange(id as SettingsTab)}
      className="w-52 shrink-0 scroll-py-2 overflow-y-auto p-2"
    />
  );
}
