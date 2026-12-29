import type { SemanticIconName } from "@conduit/design-system/icons";
import { readKb, type KbKind, type KbMeta } from "../../lib/kb";
import type { EntryMeta } from "../../types/entry";
import { useEntryStore } from "../../stores/entryStore";
import { focusSession } from "../../lib/focusSession";
import { useArticleTabsStore } from "../../stores/articleTabsStore";
import { openDashboardForEntry, openFolderView, openKnowledgeView } from "../../lib/openDashboard";
import { KNOWLEDGE_SESSION_ID, entryInfoSessionId, folderViewSessionId } from "../../lib/dashboardSessions";
import { bringVaultToFront } from "../../lib/vaultFront";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";

export const KIND_META: Readonly<Record<KbKind, { label: string; plural: string; icon: SemanticIconName }>> = {
  overview: { label: "Overview", plural: "Overview", icon: "infoCircle" },
  facts: { label: "Facts", plural: "Facts", icon: "database" },
  procedure: { label: "Procedure", plural: "Procedures", icon: "listNumbers" },
  troubleshooting: { label: "Troubleshooting", plural: "Troubleshooting", icon: "alertTriangle" },
  contact: { label: "Contact", plural: "Contacts", icon: "users" },
  playbook: { label: "Playbook", plural: "Playbooks", icon: "stack" },
  changelog: { label: "Change log", plural: "Change log", icon: "history" },
};

/** Kinds written one item per line, where a single newline must stay a line break (docs/KNOWLEDGE_BASE.md 1.1). */
const LINE_KINDS: ReadonlySet<KbKind> = new Set<KbKind>(["facts", "contact"]);

export function keepsSingleLineBreaks(kind: KbKind): boolean {
  return LINE_KINDS.has(kind);
}

export const NEW_ARTICLE_KINDS: readonly KbKind[] = ["overview", "procedure", "troubleshooting", "facts", "contact", "playbook"];

export const TEMPLATES: Readonly<Record<KbKind, string>> = {
  overview: "## What it is\n\n## What matters most\n\n## Where things are\n",
  facts: "| Item | Value |\n| --- | --- |\n| OS | |\n| Role | |\n",
  procedure: "## When to use\n\n## Steps\n1. \n2. \n\n## Check it worked\n",
  troubleshooting: "## Symptom\n\n## Cause\n\n## Fix\n",
  contact: "| Who | Role | How to reach |\n| --- | --- | --- |\n| | | |\n",
  playbook: "## Applies to\n\n## Steps\n1. \n",
  changelog: "# Change log\n",
};

export interface ArticleItem {
  entry: EntryMeta;
  kb: KbMeta;
}

export function articleOf(entry: EntryMeta | undefined): ArticleItem | null {
  if (!entry || entry.entry_type !== "document") return null;
  const kb = readKb(entry.config);
  return kb ? { entry, kb } : null;
}

export function editorLabel(kb: KbMeta): string {
  const e = kb.last_editor ?? { ...kb.author, at: "" };
  return e.kind === "agent" ? (e.name ?? "An AI agent") : "You";
}

export function contentOf(entry: EntryMeta): string {
  const c = (entry.config as { content?: unknown }).content;
  return typeof c === "string" ? c : "";
}

/** `content` without a leading "# Title" line that only repeats one of `names` (the page already shows it). */
export function withoutRepeatedTitle(content: string, names: readonly string[]): string {
  const match = /^\s*#[ \t]+(.+?)[ \t#]*(?:\r?\n|$)/.exec(content);
  if (!match) return content;
  const title = match[1].trim().toLowerCase();
  return names.some((n) => n.trim().toLowerCase() === title) ? content.slice(match[0].length).replace(/^\s*\n/, "") : content;
}

/** The dashboard tab an article belongs in when it is opened from outside one: its asset, folder, or the Knowledge page. */
function ownerHost(entry: EntryMeta): string {
  const kb = readKb(entry.config);
  if (kb?.scope === "asset" && entry.parent_entry_id && useEntryStore.getState().entries.some((e) => e.id === entry.parent_entry_id)) {
    openDashboardForEntry(entry.parent_entry_id);
    return entryInfoSessionId(entry.parent_entry_id);
  }
  if (kb?.scope === "folder" && entry.folder_id) {
    openFolderView(entry.folder_id);
    return folderViewSessionId(entry.folder_id);
  }
  openKnowledgeView();
  return KNOWLEDGE_SESSION_ID;
}

/**
 * Opens an article as a sub-tab of `host` (the dashboard tab it was opened from), or of its owner's tab.
 * `vaultId` names the article's vault when it may not be the one in front; it comes to front first.
 */
export async function openArticle(id: string, host?: string, vaultId?: string): Promise<void> {
  try {
    await bringVaultToFront(vaultId);
  } catch (err) {
    toast.error("Couldn't open the article", errorText(err, "Its vault could not be shown."));
    return;
  }
  const { hiddenEntries, shownVaultId } = useEntryStore.getState();
  const entry = hiddenEntries.find((e) => e.id === id);
  if (!entry) {
    toast.error("Couldn't open the article", "It is not in the vault any more.");
    return;
  }
  const target = host ?? ownerHost(entry);
  useArticleTabsStore.getState().openTab(target, { vaultId: shownVaultId, articleId: id });
  focusSession(target);
}
