import { useState } from "react";
import { invoke } from "../../../lib/electron";
import { useSessionStore } from "../../../stores/sessionStore";
import type { WebTabInfo } from "../../../stores/webTabStore";
import { PlusIcon } from "@conduit/design-system/icons";
import { IconButton, IconSlot, SubTab, SubTabList, cx } from "@conduit/design-system";

interface WebSubTabBarProps {
  sessionId: string;
  tabs: WebTabInfo[];
  activeTabId: string | null;
}

export default function WebSubTabBar({ sessionId, tabs, activeTabId }: WebSubTabBarProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  // Only show when 2+ tabs
  if (tabs.length < 2) return null;

  const handleSwitchTab = (tabId: string) => {
    if (tabId === activeTabId) return;
    invoke("web_session_switch_tab", { sessionId, tabId }).catch(console.error);
  };

  const handleCloseTab = async (tabId: string) => {
    try {
      const result = await invoke<{ lastTab: boolean }>("web_session_close_tab", { sessionId, tabId });
      if (result.lastTab) {
        useSessionStore.getState().closeSession(sessionId);
      }
    } catch (err) {
      console.error("[WebSubTabBar] closeTab failed:", err);
    }
  };

  const handleNewTab = async () => {
    try {
      const homeUrl = await invoke<string>("web_session_get_original_url", { sessionId });
      invoke("web_session_create_tab", { sessionId, url: homeUrl || undefined }).catch(console.error);
    } catch {
      invoke("web_session_create_tab", { sessionId }).catch(console.error);
    }
  };

  const safeHostname = (url: string) => {
    try {
      return new URL(url).hostname;
    } catch {
      return url || "New Tab";
    }
  };

  // ── Drag-to-reorder handlers ──────────────────────────────────

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDragIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropIndex(index);
  };

  const handleDrop = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (dragIndex !== null && dragIndex !== index) {
      invoke("web_session_reorder_tab", {
        sessionId,
        fromIndex: dragIndex,
        toIndex: index,
      }).catch(console.error);
    }
    setDragIndex(null);
    setDropIndex(null);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDropIndex(null);
  };

  return (
    <div className="flex shrink-0 items-end gap-0.5 border-b border-hairline bg-sheet pl-0.5 pr-2 pt-1.5">
      <SubTabList label="Pages of this session">
        {tabs.map((tab, index) => {
          const isDragging = dragIndex === index;
          const isDropTarget = dropIndex === index && dragIndex !== null && dragIndex !== index;
          const name = tab.title || safeHostname(tab.url);

          return (
            <div
              key={tab.id}
              role="presentation"
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={(e) => handleDragOver(e, index)}
              onDragLeave={() => setDropIndex(null)}
              onDrop={(e) => handleDrop(e, index)}
              onDragEnd={handleDragEnd}
              className={cx("relative shrink-0", isDragging && "opacity-50")}
            >
              <SubTab
                selected={tab.id === activeTabId}
                onSelect={() => handleSwitchTab(tab.id)}
                icon={tab.faviconImage ? <Favicon key={tab.faviconImage} image={tab.faviconImage} /> : "globe"}
                label={name}
                title={name}
                onClose={() => void handleCloseTab(tab.id)}
                closeLabel="Close tab"
                data-active={tab.id === activeTabId ? "" : undefined}
                data-drop-target={isDropTarget ? "" : undefined}
                data-dragging={isDragging ? "" : undefined}
              />
              {isDropTarget && <span className="absolute inset-y-1 -left-px w-0.5 rounded-full bg-accent" />}
            </div>
          );
        })}
      </SubTabList>
      <span className="mb-1 flex h-control-sm shrink-0 items-center">
        <IconButton size="sm" icon={PlusIcon} label="New tab" onClick={handleNewTab} />
      </span>
    </div>
  );
}

function Favicon({ image }: { image: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <IconSlot icon="globe" className="shrink-0" />;
  return <img src={image} alt="" className="size-4 shrink-0" onError={() => setBroken(true)} />;
}
