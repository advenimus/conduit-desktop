import {
  AlertTriangleIcon, BanIcon, CheckIcon, CopyIcon, FolderIcon
} from "@conduit/design-system/icons";
import { Button, Callout, Card, FIELD_LABEL_CLASS, InlineCode, ListRow, PickerField, TrayCard, cx, isNumeric } from "@conduit/design-system";
import type { EntryType } from "../../types/entry";
import EntryTypeChip from "../entries/EntryTypeChip";
import { entryTypeName } from "../entries/EntryTypeStep";
import { entryAddress } from "../entries/entryAddress";
import { titleWhenCut } from "../../lib/cutTitle";

export interface ImportPreviewEntry {
  rdmId: string;
  name: string;
  conduitType: string;
  status: "ready" | "unsupported" | "decrypt-failed" | "tier-limit" | "duplicate";
  statusMessage: string | null;
  folderPath: string | null;
  host: string | null;
  username: string | null;
  isGroupCredential: boolean;
  isDuplicate: boolean;
  existingEntryId: string | null;
}

export type DuplicateStrategy = "overwrite" | "skip";

export interface ImportEntryResult {
  name: string;
  conduitType: string;
  status: "imported" | "skipped" | "error" | "overwritten";
  message: string;
}

export interface ImportResult {
  totalParsed: number;
  imported: number;
  skipped: number;
  errors: number;
  entries: ImportEntryResult[];
}

export function SelectStep({
  filePath,
  onPickFile,
  loading,
  error,
  disabled = false,
}: {
  filePath: string | null;
  onPickFile: () => void;
  loading: boolean;
  error: string | null;
  disabled?: boolean;
}) {
  const fileName = filePath?.split(/[/\\]/).pop();
  return (
    <div className="space-y-4">
      <p>
        Choose an <InlineCode>.rdm</InlineCode> export file from Devolutions Remote Desktop Manager.
      </p>

      <div>
        <p className={cx("mb-1", FIELD_LABEL_CLASS)}>Export file</p>
        <PickerField opens="files" onClick={onPickFile} disabled={loading || disabled} placeholder="Choose file...">
          {loading ? (
            "Parsing..."
          ) : fileName ? (
            <span className="block truncate" onPointerEnter={titleWhenCut}>
              {fileName}
            </span>
          ) : null}
        </PickerField>
      </div>

      {error && <Callout tone="danger">{error}</Callout>}
    </div>
  );
}

/** Between the dialog's title and the list that scrolls under it. */
const LIST_HEAD = "shrink-0 space-y-4 px-4 pt-2 pb-4 text-body text-ink-secondary";

/** The chip of an entry that is not in the vault yet: its type's drawing and color. */
function ImportChip({ type }: { type: string }) {
  return <EntryTypeChip entry={{ entry_type: type as EntryType, credential_type: null, icon: null, color: null }} />;
}

function Name({ children }: { children: string }) {
  return (
    <span className="block truncate" onPointerEnter={titleWhenCut}>
      {children}
    </span>
  );
}

/** A web entry shows only its host, as everywhere else in the app: its address can hold a login. */
function hostOf({ conduitType, host, username }: ImportPreviewEntry): string | null {
  return conduitType === "web" ? entryAddress({ entry_type: "web", host, username }) : host;
}

/** How many of the found entries can be imported, and what becomes of the rest. It stays over the list while that scrolls. */
export function PreviewSummary({
  readyCount,
  decryptFailedCount,
  unsupportedCount,
  tierLimitCount,
  duplicateCount,
  duplicatePrompt,
  onDuplicateStrategy,
  error,
}: {
  readyCount: number;
  decryptFailedCount: number;
  unsupportedCount: number;
  tierLimitCount: number;
  duplicateCount: number;
  duplicatePrompt: boolean;
  onDuplicateStrategy: (strategy: DuplicateStrategy) => void;
  error: string | null;
}) {
  return (
    <div className={LIST_HEAD}>
      <div className="flex flex-wrap gap-x-4 gap-y-2 tabular-nums">
        <span className="flex items-center gap-1.5 text-success">
          <CheckIcon size={16} />
          {readyCount} ready
        </span>
        {decryptFailedCount > 0 && (
          <span className="flex items-center gap-1.5 text-warning">
            <AlertTriangleIcon size={16} />
            {decryptFailedCount} credential{decryptFailedCount !== 1 ? "s" : ""} could not be decrypted
          </span>
        )}
        {duplicateCount > 0 && (
          <span className="flex items-center gap-1.5 text-warning">
            <CopyIcon size={16} />
            {duplicateCount} duplicate{duplicateCount !== 1 ? "s" : ""}
          </span>
        )}
        {unsupportedCount > 0 && (
          <span className="flex items-center gap-1.5 text-ink-muted">
            <BanIcon size={16} />
            {unsupportedCount} unsupported
          </span>
        )}
        {tierLimitCount > 0 && (
          <span className="flex items-center gap-1.5 text-danger">
            <BanIcon size={16} />
            {tierLimitCount} over your plan's limit
          </span>
        )}
      </div>

      {error && <Callout tone="danger">{error}</Callout>}

      {duplicatePrompt && (
        <Callout
          tone="warning"
          actions={
            <>
              <Button size="sm" variant="primary" onClick={() => onDuplicateStrategy("overwrite")}>
                Overwrite all
              </Button>
              <Button size="sm" onClick={() => onDuplicateStrategy("skip")}>
                Skip all
              </Button>
            </>
          }
        >
          {duplicateCount} {duplicateCount === 1 ? "entry already exists" : "entries already exist"} in your vault.
        </Callout>
      )}

    </div>
  );
}

/** What the file holds, a card for each folder. */
export function PreviewList({ groupedEntries }: { groupedEntries: Map<string, ImportPreviewEntry[]> }) {
  return Array.from(groupedEntries.entries()).map(([folder, entries]) => (
    <TrayCard
      key={folder}
      leading={<FolderIcon size={16} className="text-ink-muted" />}
      title={
        <span className="block truncate" onPointerEnter={titleWhenCut}>
          {folder || "Top level"}
        </span>
      }
      meta={entries.length}
    >
      {entries.map((entry) => (
        <PreviewEntryRow key={entry.rdmId} entry={entry} />
      ))}
    </TrayCard>
  ));
}

function PreviewEntryRow({ entry }: { entry: ImportPreviewEntry }) {
  const host = hostOf(entry);
  return (
    <ListRow
      size="lg"
      leading={<ImportChip type={entry.conduitType} />}
      meta={
        <>
          {host && (
            <span className={cx("max-w-48 truncate", !isNumeric(host) && "normal-nums")} onPointerEnter={titleWhenCut}>
              {host}
            </span>
          )}
          <StatusBadge status={entry.status} />
        </>
      }
    >
      <Name>{entry.name}</Name>
    </ListRow>
  );
}

function StatusBadge({ status }: { status: ImportPreviewEntry["status"] }) {
  switch (status) {
    case "ready":
      return (
        <span className="flex text-success">
          <CheckIcon size={16} />
        </span>
      );
    case "duplicate":
      return (
        <span className="flex text-warning" title="Duplicate entry">
          <CopyIcon size={16} />
        </span>
      );
    case "decrypt-failed":
      return (
        <span className="flex text-warning" title="Password decryption failed">
          <AlertTriangleIcon size={16} />
        </span>
      );
    case "unsupported":
      return (
        <span className="flex text-ink-muted" title="Unsupported type">
          <BanIcon size={16} />
        </span>
      );
    case "tier-limit":
      return (
        <span className="flex text-danger" title="Over your plan's limit">
          <BanIcon size={16} />
        </span>
      );
  }
}

export function ResultsSummary({ result }: { result: ImportResult }) {
  return (
    <p data-cv-import-counts="" className={cx(LIST_HEAD, "text-body font-medium tabular-nums text-ink")}>
      {result.imported} imported, {result.skipped} skipped, {result.errors} {result.errors === 1 ? "error" : "errors"}
    </p>
  );
}

export function ResultsList({ result }: { result: ImportResult }) {
  return (
    <Card inset="none">
      <div className="py-1">
        {result.entries.map((entry, i) => (
          <ResultRow key={i} entry={entry} />
        ))}
      </div>
    </Card>
  );
}

const typeName = (type: string): string => entryTypeName(type as EntryType) ?? type;

/** What happened is a sentence when an entry was skipped or failed, so it has a line of its own in every row. */
function ResultRow({ entry }: { entry: ImportEntryResult }) {
  return (
    <ListRow
      wideInset
      leading={<ImportChip type={entry.conduitType} />}
      description={
        <span className="block truncate" onPointerEnter={titleWhenCut}>
          {entry.message}
        </span>
      }
      meta={
        <>
          <span>{typeName(entry.conduitType)}</span>
          <ResultIcon status={entry.status} />
        </>
      }
    >
      <Name>{entry.name}</Name>
    </ListRow>
  );
}

function ResultIcon({ status }: { status: ImportEntryResult["status"] }) {
  switch (status) {
    case "imported":
      return <CheckIcon size={16} className="shrink-0 text-success" />;
    case "overwritten":
      return <CopyIcon size={16} className="shrink-0 text-ink-muted" />;
    case "skipped":
      return <BanIcon size={16} className="shrink-0 text-warning" />;
    case "error":
      return <AlertTriangleIcon size={16} className="shrink-0 text-danger" />;
  }
}

export function groupByFolder(entries: ImportPreviewEntry[]): Map<string, ImportPreviewEntry[]> {
  const map = new Map<string, ImportPreviewEntry[]>();

  for (const entry of entries) {
    // Skip pure folder entries (no credentials)
    if (entry.conduitType === "folder" && !entry.isGroupCredential) continue;

    const folder = entry.folderPath ?? "";
    map.set(folder, [...(map.get(folder) ?? []), entry]);
  }

  return map;
}
