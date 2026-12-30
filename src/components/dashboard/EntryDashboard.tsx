import { useEffect, useState } from "react";
import { useEntryTotp } from "../../lib/entryTotp";
import { useEntryStore } from "../../stores/entryStore";
import { useSessionStore } from "../../stores/sessionStore";
import { useVaultStore } from "../../stores/vaultStore";
import { useOpenEntryIds } from "../../lib/openEntries";
import { openOrShowEntry } from "../../lib/entrySessions";
import { entryInfoSessionId } from "../../lib/dashboardSessions";
import EntryTypeChip from "../entries/EntryTypeChip";
import { toast } from "../common/Toast";
import MarkdownRenderer from "../markdown/MarkdownRenderer";
import PasswordHistoryDialog from "../vault/PasswordHistoryDialog";
import EntryConflictInline from "../sync/EntryConflictInline";
import NotesSecurityBanners from "../secrets/NotesSecurityBanners";
import EntrySidePanel from "../knowledge/EntrySidePanel";
import EntryMigrationBanner from "../knowledge/EntryMigrationBanner";
import { withoutRepeatedTitle } from "../knowledge/kbUi";
import type { EntryDetail, ResolvedCredential } from "../../types/entry";
import { Button, CountdownRing, cx, FactList, IconButton, PageHeader, Tag } from "@conduit/design-system";
import { DetailRow } from "./EntryDetailParts";
import { PAGE_COLUMN, PAGE_HEAD } from "./pageLayout";
import { errorText } from "../../lib/errorText";
import ReachabilityRow from "./entry/ReachabilityRow";
import ConnectionHistorySection from "./entry/ConnectionHistorySection";
import { isCheckable } from "./reachability/reachabilityTarget";
import { entryKindOf, typeLabel } from "../../lib/entryKind";
import { titleWhenCut } from "../../lib/cutTitle";
import { vaultInvoke } from "../../lib/vaultInvoke";
import { copyEntryPassword, copyEntrySecret } from "../../lib/entryLogin";

const HISTORY_TYPES: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web", "command"]);

interface EntryDashboardProps {
  entryId: string;
}

function formatRelativeDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  const formatted = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  if (diffDays === 0) return `${formatted} (today)`;
  if (diffDays === 1) return `${formatted} (yesterday)`;
  if (diffDays < 7) return `${formatted} (${diffDays}d ago)`;
  if (diffDays < 30) {
    const weeks = Math.floor(diffDays / 7);
    return `${formatted} (${weeks}w ago)`;
  }
  if (diffDays < 365) {
    const months = Math.floor(diffDays / 30);
    return `${formatted} (${months}mo ago)`;
  }
  const years = Math.floor(diffDays / 365);
  return `${formatted} (${years}y ago)`;
}

/** The details: under the head in a narrow pane, else the left column, which stays narrow enough to read a value and reach its button. */
const DETAILS = cx(
  "border-b border-hairline @lg:w-2/5 @lg:max-w-md @lg:min-w-64 @lg:shrink-0 @lg:overflow-y-auto @lg:border-r @lg:border-b-0",
  // The scrollbar's 8px are always kept free and come out of the right padding, so the values end at one place with and without it.
  "@lg:[scrollbar-gutter:stable] @lg:pr-2 @xl:pr-4",
);

/** What stands for a saved password: the window never holds it. */
const HIDDEN = "\u2022".repeat(8);

const PREVIEW_CHARS = 500;

/** The start of a document, cut at PREVIEW_CHARS and at the box height; the whole text is one click away in the header. */
function DocumentPreview({ content: saved, name }: { content: string; name: string }) {
  const content = withoutRepeatedTitle(saved, [name]);
  if (!content.trim()) return <p className="mb-4 text-body text-ink-muted">Empty document</p>;
  return (
    <div className="mb-4">
      <div className="max-h-40 overflow-hidden">
        <MarkdownRenderer content={content.slice(0, PREVIEW_CHARS)} />
      </div>
      {content.length > PREVIEW_CHARS && <p className="mt-1 text-meta text-ink-muted">Showing the start of the document</p>}
    </div>
  );
}

export default function EntryDashboard({ entryId }: EntryDashboardProps) {
  const { entries, updateEntry, getEntry, resolveCredential } = useEntryStore();
  const entry = entries.find((e) => e.id === entryId);
  const sessionOpen = useOpenEntryIds(useVaultStore((s) => s.activeVaultId)).has(entryId);

  const [fullEntry, setFullEntry] = useState<EntryDetail | null>(null);
  const [credential, setCredential] = useState<ResolvedCredential | null>(null);
  const [showPasswordHistory, setShowPasswordHistory] = useState(false);

  useEffect(() => {
    if (!entry) return;
    // Load full entry details
    getEntry(entryId).then(setFullEntry).catch(() => setFullEntry(null));
    // Resolve credential if it's a connection type (not credential or document)
    if (entry.entry_type !== "credential" && entry.entry_type !== "document") {
      resolveCredential(entryId).then(setCredential).catch(() => setCredential(null));
    } else {
      setCredential(null);
    }
  }, [entryId, entry, getEntry, resolveCredential]);

  // The current code comes from the main process; the window never holds the seed.
  const totpResult = useEntryTotp(fullEntry?.has_totp ? entryId : null);
  const totpConfig = fullEntry?.config as Record<string, unknown> | undefined;
  const totpIssuer = (totpConfig?.totp_issuer as string) ?? null;
  const totpLabel = (totpConfig?.totp_label as string) ?? null;

  if (!entry) {
    return (
      <div className="flex-1 flex items-center justify-center bg-sheet">
        <p className="text-body text-ink-muted">Entry not found</p>
      </div>
    );
  }

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error(`Failed to copy ${label}`);
    }
  };

  const handleToggleFavorite = () => {
    updateEntry(entryId, { is_favorite: !entry.is_favorite });
  };

  const handleOpen = () => {
    if (entry.entry_type !== "credential") {
      // If viewing from a dashboard tab, close it first so the new session replaces it
      const dashboardSessionId = entryInfoSessionId(entryId);
      const { sessions, closeSession } = useSessionStore.getState();
      if (sessions.some((s) => s.id === dashboardSessionId)) {
        closeSession(dashboardSessionId);
      }
      void openOrShowEntry(entryId);
    }
  };

  const handleOpenExternal = async () => {
    try {
      await vaultInvoke("entry_open_external", { id: entryId });
      toast.success("Opened in external app");
    } catch (err) {
      toast.error(errorText(err, "Failed to open externally"));
    }
  };

  const handleEdit = () => {
    document.dispatchEvent(new CustomEvent("conduit:edit-entry", { detail: entryId }));
  };

  const isConnectionType = ["ssh", "rdp", "vnc", "web"].includes(entry.entry_type);

  // Determine displayed username/password
  const displayUsername = credential?.username ?? entry.username;
  // A saved password is never shown: the main process copies it.
  const hasPassword = !!fullEntry?.has_password || !!credential?.has_password;

  return (
    <>
    <div className="@container flex flex-1 flex-col overflow-hidden bg-sheet">
      <div className={PAGE_HEAD}>
        <PageHeader
          kind="entry"
          leading={<EntryTypeChip entry={entry} size="lg" live={sessionOpen} />}
          title={
            <span className="block truncate" onPointerEnter={titleWhenCut}>
              {entry.name}
            </span>
          }
          meta={typeLabel(entryKindOf(entry))}
          actions={
            <>
              <div className="flex items-center gap-0.5">
                <IconButton
                  icon={entry.is_favorite ? "starFilled" : "star"}
                  label={entry.is_favorite ? "Remove from favorites" : "Add to favorites"}
                  onClick={handleToggleFavorite}
                  tone={entry.is_favorite ? "favorite" : "default"}
                />
                <IconButton icon="pencil" label="Edit entry" onClick={handleEdit} />
                {isConnectionType && <IconButton icon="externalLink" label="Open in external app" onClick={handleOpenExternal} />}
              </div>
              {entry.entry_type !== "credential" && (
                <Button variant="primary" onClick={handleOpen}>
                  {entry.entry_type === "document" ? "Open document" : "Open session"}
                </Button>
              )}
            </>
          }
        />
      </div>

      <EntryConflictInline entryId={entryId} mode="detail" />
      <NotesSecurityBanners entry={entry} />
      <EntryMigrationBanner entry={entry} />

      {/* Details on the left, knowledge and notes on the right; in a pane under 512px one under the other */}
      <div className="min-h-0 flex-1 overflow-y-auto @lg:flex @lg:overflow-hidden">
        <div className={cx(PAGE_COLUMN, DETAILS)}>
          {entry.entry_type === "document" && <DocumentPreview content={(entry.config as { content?: string })?.content ?? ""} name={entry.name} />}

          <FactList layout="above">
            {entry.entry_type !== "document" && entry.host && (
              <DetailRow label="Host" mono actions={<IconButton size="sm" icon="copy" label="Copy host" onClick={() => copyToClipboard(entry.host!, "Host")} />}>
                {`${entry.host}${entry.port ? `:${entry.port}` : ""}`}
              </DetailRow>
            )}
            {isCheckable(entry) && <ReachabilityRow entry={entry} />}
            {entry.entry_type !== "document" && displayUsername && (
              <DetailRow label="Username" mono actions={<IconButton size="sm" icon="copy" label="Copy username" onClick={() => copyToClipboard(displayUsername, "Username")} />}>
                {displayUsername}
              </DetailRow>
            )}
            {entry.entry_type !== "document" && hasPassword && (
              <DetailRow
                label="Password"
                mono
                actions={
                  <>
                    <IconButton size="sm" icon="copy" label="Copy password" onClick={() => void copyEntryPassword(entryId)} />
                    <IconButton size="sm" icon="history" label="Password history" onClick={() => setShowPasswordHistory(true)} />
                  </>
                }
              >
                {HIDDEN}
              </DetailRow>
            )}
            {totpResult && (
              <DetailRow label="One-time password" actions={<IconButton size="sm" icon="copy" label="Copy code" onClick={() => void copyEntrySecret(entryId, "totp")} />}>
                <span className="flex flex-wrap items-center gap-x-2">
                  <span data-cv-totp-code="" className="font-mono">
                    {totpResult.code.slice(0, Math.ceil(totpResult.code.length / 2))}
                    {" "}
                    {totpResult.code.slice(Math.ceil(totpResult.code.length / 2))}
                  </span>
                  <CountdownRing label="Time left for this code" remaining={totpResult.remainingSeconds} period={totpResult.period} />
                  {totpIssuer && (
                    <span className="text-meta text-ink-muted">
                      {totpIssuer}{totpLabel ? ` (${totpLabel})` : ""}
                    </span>
                  )}
                </span>
              </DetailRow>
            )}
            {entry.entry_type !== "document" && entry.domain && (
              <DetailRow label="Domain" mono>
                {entry.domain}
              </DetailRow>
            )}
            {entry.entry_type !== "document" && credential && credential.source !== "inline" && (
              <DetailRow label="Credential">
                {`${credential.source}${credential.source_entry_id ? " (entry)" : credential.source_folder_id ? " (folder)" : ""}`}
              </DetailRow>
            )}
            {entry.tags.length > 0 && (
              <DetailRow label="Tags">
                <span className="flex flex-wrap gap-1">
                  {entry.tags.map((tag) => (
                    <Tag key={tag}>{tag}</Tag>
                  ))}
                </span>
              </DetailRow>
            )}
            <DetailRow label="Created">{formatRelativeDate(entry.created_at)}</DetailRow>
            <DetailRow label="Modified">{formatRelativeDate(entry.updated_at)}</DetailRow>
          </FactList>

          {HISTORY_TYPES.has(entry.entry_type) && <ConnectionHistorySection entryId={entryId} />}
        </div>

        {/* Right: Knowledge and notes */}
        <EntrySidePanel entry={entry} />
      </div>
    </div>
    {showPasswordHistory && (
      <PasswordHistoryDialog
        entryId={entryId}
        entryName={entry.name}
        onClose={() => setShowPasswordHistory(false)}
      />
    )}
    </>
  );
}
