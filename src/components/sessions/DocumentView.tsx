import { useState, useRef, useCallback, useEffect, useId } from "react";
import { useEntryStore } from "../../stores/entryStore";
import { vaultEntriesOf } from "../../stores/vault-entries";
import { useVaultStore } from "../../stores/vaultStore";
import { namedOpenVaults } from "../vault-panel/named-vaults";
import { bringVaultToFront } from "../../lib/vaultFront";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";
import MarkdownRenderer from "../markdown/MarkdownRenderer";
import type { ToolbarAction } from "../markdown/markdownToolbar";
import FormattingBar from "../markdown/FormattingBar";
import ConfirmDialog from "../common/ConfirmDialog";
import { CloseIcon, FileTextIcon, FloppyIcon, PencilIcon } from "../../lib/icons";
import { Button, EmptyState, IconSlot, SECTION_LABEL_CLASS } from "../ui";
import ArticleHeader from "../knowledge/ArticleHeader";
import { articleOf, KIND_META, keepsSingleLineBreaks, withoutRepeatedTitle } from "../knowledge/kbUi";
import { kbCall } from "../knowledge/kbActions";
import { formatSecretRef, hasUnseenAgentEdit } from "../../lib/kb";
import { dropUnsaved, holdUnsaved } from "../../stores/unsavedArticlesStore";

interface DocumentViewProps {
  entryId: string;
  /** The document's vault; the vault in front when left out. */
  vaultId?: string | null;
  isActive: boolean;
  /** Told whenever the editor gains or loses unsaved changes (article sub-tabs ask before closing). */
  onDirtyChange?: (dirty: boolean) => void;
}

export default function DocumentView({ entryId, vaultId = null, isActive, onDirtyChange }: DocumentViewProps) {
  const frontId = useVaultStore((s) => s.activeVaultId);
  const entry = useEntryStore((s) => {
    const own = vaultEntriesOf(s, vaultId, frontId);
    return own.entries.find((e) => e.id === entryId) ?? own.hiddenEntries.find((e) => e.id === entryId);
  });
  // The editor and the article's actions act on the vault in front, so they show only while this one is.
  const inFront = useEntryStore((s) => vaultId === null || (frontId === vaultId && (s.shownVaultId ?? frontId) === vaultId));
  const vaultName = useVaultStore((s) => (vaultId === null ? null : namedOpenVaults(s.openVaults).find((v) => v.id === vaultId)?.name ?? null));
  const updateEntry = useEntryStore((s) => s.updateEntry);
  const article = articleOf(entry);

  const savedContent = (entry?.config as { content?: string })?.content ?? "";

  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState(savedContent);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isDirty = entry !== undefined && isEditing && draftContent !== savedContent;
  const keepsLineBreaks = article !== null && keepsSingleLineBreaks(article.kb.kind);
  // An article's header shows its kind's glyph, as its sub-tab does.
  const headerIcon = article ? (KIND_META[article.kb.kind] ?? KIND_META.facts).icon : FileTextIcon;
  useEffect(() => onDirtyChange?.(isDirty), [isDirty, onDirtyChange]);
  // A draft lives only while its article can be read: a lock or close of its vault drops it, as a lock
  // drops every session, and the editor that goes with it has no unsaved changes left to report.
  useEffect(() => {
    if (!entry) setIsEditing(false);
  }, [entry]);
  const reportDirty = useRef(onDirtyChange);
  reportDirty.current = onDirtyChange;
  useEffect(() => () => reportDirty.current?.(false), []);
  const editor = useId();
  const draftVault = vaultId ?? frontId;
  const draftName = entry?.name ?? "";
  useEffect(() => {
    if (!isDirty) return;
    holdUnsaved(editor, { vaultId: draftVault, name: draftName });
    return () => dropUnsaved(editor);
  }, [isDirty, editor, draftVault, draftName]);

  // Sync draft when saved content changes externally (e.g. after save)
  useEffect(() => {
    if (!isEditing) {
      setDraftContent(savedContent);
    }
  }, [savedContent, isEditing]);

  const handleEdit = () => {
    setDraftContent(savedContent);
    setIsEditing(true);
  };

  const handleSave = async () => {
    if (article) {
      // Article saves go through the knowledge store so they get a revision and encrypt secrets.
      if ((await kbCall("kb_update", { id: entryId, content: draftContent }, "Couldn't save the article", vaultId)) === null) return;
    } else {
      await updateEntry(entryId, {
        config: { ...(entry?.config ?? {}), content: draftContent },
      }, vaultId ?? undefined);
    }
    setIsEditing(false);
  };

  const insertRefAtCursor = useCallback(
    ({ id, label }: { id: string; label: string }) => {
      const ta = textareaRef.current;
      const at = ta?.selectionStart ?? draftContent.length;
      const lineStart = draftContent.lastIndexOf("\n", at - 1) + 1;
      const inTable = draftContent.slice(lineStart).trimStart().startsWith("|");
      const ref = formatSecretRef(id, inTable ? null : label);
      setDraftContent(draftContent.slice(0, at) + ref + draftContent.slice(ta?.selectionEnd ?? at));
    },
    [draftContent]
  );

  const handleCancel = () => {
    if (isDirty) {
      setShowCloseConfirm(true);
      return;
    }
    setIsEditing(false);
  };

  const handleConfirmDiscard = () => {
    setShowCloseConfirm(false);
    setDraftContent(savedContent);
    setIsEditing(false);
  };

  const handleToolbar = useCallback(
    (action: ToolbarAction) => {
      if ("separator" in action) return;
      const ta = textareaRef.current;
      if (!ta) return;
      const result = action.action(ta, draftContent);
      setDraftContent(result.text);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(result.selStart, result.selEnd);
      });
    },
    [draftContent]
  );

  const wordCount = draftContent.trim()
    ? draftContent.trim().split(/\s+/).filter(Boolean).length
    : 0;

  if (!entry) {
    return (
      <div className="flex-1 flex items-center justify-center bg-editor">
        <p className="text-ink-muted">Document not found</p>
      </div>
    );
  }

  if (!isActive) {
    return null;
  }

  if (!inFront) {
    const showVault = async () => {
      try {
        await bringVaultToFront(vaultId);
      } catch (err) {
        toast.error(`Couldn't switch to ${vaultName ?? "its vault"}`, errorText(err, "Try again."));
      }
    };
    return (
      <div className="flex flex-1 items-center justify-center bg-editor" data-cv-doc-elsewhere={vaultId ?? ""}>
        <EmptyState
          icon={headerIcon}
          title={`${entry.name} is in ${vaultName ?? "another vault"}`}
          description={isDirty ? "Your unsaved changes are kept" : `Switch to ${vaultName ?? "its vault"} to read or edit it`}
          action={
            <Button size="sm" onClick={() => void showVault()}>
              Switch to {vaultName ?? "its vault"}
            </Button>
          }
        />
      </div>
    );
  }

  // View mode
  if (!isEditing) {
    return (
      <div className="flex-1 flex flex-col bg-editor h-full">
        {/* Header bar */}
        <div className="flex items-center gap-3 px-4 py-2 border-b border-divider bg-editor">
          <IconSlot icon={headerIcon} className="shrink-0 text-entry-document" />
          <span className="text-body font-semibold text-ink truncate flex-1">{entry.name}</span>
          <span className="text-meta text-ink-muted">{wordCount} words</span>
          {/* The review banner's Review is the one primary while it shows. */}
          <Button size="sm" variant={article && hasUnseenAgentEdit(article.kb) ? "secondary" : "primary"} icon={PencilIcon} onClick={handleEdit}>
            Edit
          </Button>
        </div>

        {article && <ArticleHeader entry={entry} kb={article.kb} vaultId={vaultId} />}

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 allow-select">
          {savedContent.trim() ? (
            <div className="max-w-3xl mx-auto">
              <MarkdownRenderer content={withoutRepeatedTitle(savedContent, [entry.name])} lineBreaks={keepsLineBreaks} />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-ink-muted">
              <FileTextIcon size={20} className="mb-2" />
              <p className="text-body">This document is empty</p>
              <Button variant="link" className="mt-3" onClick={handleEdit}>
                Start writing
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Edit mode — split pane
  return (
    <>
      <div className="flex-1 flex flex-col bg-editor h-full">
        {/* Header bar */}
        <div className="flex items-center gap-3 px-4 py-2 border-b border-divider bg-editor">
          <IconSlot icon={headerIcon} className="shrink-0 text-entry-document" />
          <span className="text-body font-semibold text-ink truncate">{entry.name}</span>
          {isDirty && (
            <span className="text-meta text-warning">Unsaved changes</span>
          )}
          <div className="flex-1" />
          <span className="text-meta text-ink-muted">{wordCount} words</span>
          <Button size="sm" variant="ghost" icon={CloseIcon} onClick={handleCancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" icon={FloppyIcon} onClick={handleSave}>
            Save
          </Button>
        </div>

        {/* The editor takes three fifths; both sit inside the padded body, so the focus ring stays on screen. */}
        <div className="flex min-h-0 flex-1 gap-4 p-4">
          <div className="flex min-w-0 flex-[3] flex-col gap-2">
            <FormattingBar onAction={handleToolbar} ownerId={entry.id} onInsertRef={insertRefAtCursor} />
            <textarea
              ref={textareaRef}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder="Write markdown..."
              aria-label="Article text"
              autoFocus
              className="min-h-0 w-full flex-1 resize-none rounded-md bg-well px-3 py-2 font-mono text-body text-ink"
            />
          </div>

          <div className="flex min-w-0 flex-[2] flex-col overflow-hidden rounded-md border border-divider" data-cv-doc-preview="">
            <div className={`shrink-0 px-3 pt-2 pb-1 ${SECTION_LABEL_CLASS}`}>Preview</div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 allow-select">
              {draftContent.trim() ? (
                <MarkdownRenderer content={draftContent} lineBreaks={keepsLineBreaks} />
              ) : (
                <p className="text-body text-ink-muted">Nothing to preview</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {showCloseConfirm && (
        <ConfirmDialog
          title="Discard your changes?"
          message="Your changes to this document are not saved."
          confirmLabel="Discard"
          variant="danger"
          onConfirm={handleConfirmDiscard}
          onCancel={() => setShowCloseConfirm(false)}
        />
      )}
    </>
  );
}
