import { useCallback, useState } from "react";
import { Button, IconButton, IconSlot, Textarea, TextInput, cx } from "@conduit/design-system";
import { syncApi } from "../../lib/sync-api";
import { errorText } from "../../lib/errorText";
import { useEntryStore } from "../../stores/entryStore";
import { useSyncStore } from "../../stores/syncStore";
import { toast } from "../common/Toast";
import type { ConflictVersion, FieldChoiceDto, FieldConflict } from "../../types/sync";
import {
  canUseVersion,
  conflictFieldKey,
  enteredValueChoice,
  isCodeValue,
  isLongTextField,
  keepBothCopyNames,
  isWordsOnly,
  offersEnteredValue,
  versionChoice,
  versionText,
  type NameLookup,
} from "./conflict-logic";
import ReviewBlock from "./ReviewBlock";
import VersionCaption from "./VersionCaption";

const SINGLE_VERSION_KEY_REGS = new Set(["private_key", "totp_secret"]);

/** Folder and item names for Location and Linked credential versions. */
export function useNameLookup(): NameLookup {
  const entries = useEntryStore((s) => s.entries);
  const folders = useEntryStore((s) => s.folders);
  return useCallback(
    (kind, id) => (kind === "folder" ? folders.find((f) => f.id === id)?.name : entries.find((e) => e.id === id)?.name),
    [entries, folders],
  );
}

async function resolveField(field: FieldConflict, choice: FieldChoiceDto, success: string): Promise<boolean> {
  try {
    await useSyncStore.getState().resolve({ kind: "field", key: field.key, choice });
    toast.success(success);
    return true;
  } catch (err) {
    toast.error("Could not save your choice", errorText(err, "Try again."));
    return false;
  }
}

interface VersionLineProps {
  field: FieldConflict;
  version: ConflictVersion;
  busy: boolean;
  names: NameLookup;
  onUse: (v: ConflictVersion) => void;
}

function VersionValue({ field, version, text }: { field: FieldConflict; version: ConflictVersion; text: string }) {
  if (isWordsOnly(field, version)) {
    return (
      <span data-cv-review-value="" className="text-body text-ink-muted">
        {text}
      </span>
    );
  }
  if (isLongTextField(field)) {
    return (
      <pre data-cv-review-value="" className="allow-select max-h-48 min-w-0 flex-1 overflow-auto rounded-md bg-well px-2.5 py-2 font-sans text-body whitespace-pre-wrap text-ink wrap-break-word">
        {text}
      </pre>
    );
  }
  return (
    <span data-cv-review-value="" className={cx("allow-select min-w-0 text-body text-ink wrap-anywhere", isCodeValue(field) && "font-mono")}>
      {text}
    </span>
  );
}

function VersionCell({ field, version, busy, names, onUse }: VersionLineProps) {
  // A secret version is copied by the main process, never shown here.
  const copySecret = async () => {
    try {
      const res = await syncApi.copySecret(field.key, version.id);
      if (res.copied) toast.success(`${field.label} copied`);
      else toast.error("This version has no value to copy");
    } catch (err) {
      toast.error("Could not copy the value", errorText(err, "Try again."));
    }
  };
  const usable = canUseVersion(version);
  return (
    // The version in use has a stronger line and says so in words.
    <div data-cv-review-version="" className={cx("flex min-w-0 flex-col gap-0.5 rounded-lg border p-3", version.provisional ? "border-ink-muted" : "border-line")}>
      {/* The whole width is the value's: a long address then breaks as late as it can. */}
      <div className={cx("flex min-h-5 items-start gap-1", isLongTextField(field) && "mb-1.5")}>
        <VersionValue field={field} version={version} text={versionText(field, version, null, names)} />
        {version.masked && usable && (
          // As high as the words, so a value with a Copy button stands level with one without.
          <span className="flex h-5 items-center">
            <IconButton size="sm" icon="copy" label="Copy" onClick={() => void copySecret()} />
          </span>
        )}
      </div>
      {/* As high as the version beside it, so the two buttons stand level. */}
      <div className="flex flex-1 items-center gap-3">
        <div className="min-w-0 flex-1 space-y-0.5 self-start">
          <VersionCaption version={version} />
          {version.provisional && (
            <p className="flex items-center gap-1 text-meta font-medium text-ink">
              <IconSlot icon="check" size={12} className="shrink-0" />
              In use now
            </p>
          )}
        </div>
        {usable && (
          <Button size="sm" className="shrink-0" disabled={busy} onClick={() => onUse(version)}>
            Use this
          </Button>
        )}
      </div>
    </div>
  );
}

interface ConflictFieldRowProps {
  field: FieldConflict;
  /** The item's name, for [Keep both] copy names. */
  itemTitle: string;
  /** Hide [Decide later] (inline display in the entry views). */
  compact?: boolean;
}

/** One conflicted field: every version, [Use this], a different value, [Keep both], [Decide later]. */
export default function ConflictFieldRow(props: ConflictFieldRowProps) {
  return <FieldRow key={conflictFieldKey(props.field)} {...props} />;
}

function FieldRow({ field, itemTitle, compact = false }: ConflictFieldRowProps) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const names = useNameLookup();

  const run = async (choice: FieldChoiceDto, success: string) => {
    setBusy(true);
    const ok = await resolveField(field, choice, success);
    setBusy(false);
    if (ok) setEditing(false);
  };

  const saveDraft = () => {
    const entered = enteredValueChoice(field, draft);
    if (!entered.ok) {
      setDraftError(entered.error);
      return;
    }
    setDraftError(null);
    void run(entered.choice, `${field.label} updated.`);
  };

  const decideLater = async () => {
    setBusy(true);
    try {
      await useSyncStore.getState().snooze(field.snoozeKey);
    } catch (err) {
      toast.error("Could not snooze", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ReviewBlock title={field.label} meta={`${field.versions.length} versions`}>
      <div className="@container space-y-3">
        {field.staleRevert && <p className="text-meta text-ink-muted">An older Conduit app changed this back to an earlier value.</p>}
        {field.invariantGuard && <p className="text-meta text-ink-muted">Two versions were kept after a repair.</p>}
        {field.secret && SINGLE_VERSION_KEY_REGS.has(field.key.reg) && (
          <p className="text-meta text-warning">
            The versions you don't pick are removed from this item. Copy any key you still need before you choose.
          </p>
        )}
        <div className="grid gap-2 @md:grid-cols-2">
          {field.versions.map((v) => (
            <VersionCell
              key={v.id}
              field={field}
              version={v}
              busy={busy}
              names={names}
              onUse={(ver) => void run(versionChoice(ver), `${field.label} resolved.`)}
            />
          ))}
        </div>
        {editing && (
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              {isLongTextField(field) ? (
                <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus rows={6} mono={isCodeValue(field)} />
              ) : (
                <TextInput size="sm" type={field.secret ? "password" : "text"} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus mono={isCodeValue(field)} />
              )}
            </div>
            <Button size="sm" variant="primary" disabled={busy} onClick={saveDraft}>Save</Button>
            <Button size="sm" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        )}
        {draftError && <p data-cv-error="" className="text-meta text-danger">{draftError}</p>}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {!editing && offersEnteredValue(field) && (
            <Button size="sm" disabled={busy} onClick={() => setEditing(true)}>
              Enter a different value...
            </Button>
          )}
          {field.keepBothOffered && (
            <Button size="sm" disabled={busy} onClick={() => void run({ kind: "keep-both", copyNames: keepBothCopyNames(itemTitle, field) }, "Kept both versions.")}>
              Keep both
            </Button>
          )}
          {!compact && (
            <Button size="sm" disabled={busy} onClick={() => void decideLater()}>
              Decide later
            </Button>
          )}
        </div>
      </div>
    </ReviewBlock>
  );
}
