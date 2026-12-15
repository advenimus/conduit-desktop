import { useState, useCallback, type JSX } from "react";
import { invoke } from "../../lib/electron";
import {
  DesktopIcon, FileImportIcon, FolderIcon, GlobeWwwIcon, KeyIcon, ServerIcon, TerminalIcon
} from "../../lib/icons";
import { Button, Callout, cx, Dialog, FIELD_LABEL_CLASS, FormField, Hint, IconButton, TextInput } from "../ui";
import { ResultSummary, WorkingState } from "./TransferStates";
import { vaultInvoke } from "../../lib/vaultInvoke";
import ImportTargetField from "../import/ImportTargetField";
import { useImportTarget } from "../import/importTarget";
import { formatDate } from "../../lib/format";

interface FolderTreeItem {
  id: string;
  name: string;
  parent_id: string | null;
}

interface ImportPreview {
  source_vault_name: string;
  exported_at: string;
  scope: string;
  scope_path: string | null;
  folder_count: number;
  entry_count: number;
  entry_type_counts: Record<string, number>;
  folder_tree: FolderTreeItem[];
}

interface ImportResult {
  foldersCreated: number;
  entriesCreated: number;
  credentialRefsRemapped: number;
  credentialRefsCleared: number;
}

type Step = "file" | "preview" | "importing" | "results";

interface Props {
  onClose: () => void;
}

export default function VaultImportDialog({ onClose }: Props) {
  const [step, setStep] = useState<Step>("file");
  const [filePath, setFilePath] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const target = useImportTarget();
  const targetChosen = target.vaultId !== null;

  const canClose = step !== "importing";

  // ── Step 1: Pick file ───────────────────────────────────────────
  const handlePickFile = useCallback(async () => {
    try {
      const path = await invoke<string | null>("import_pick_export_file");
      if (!path) return;
      setFilePath(path);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // ── Step 1→2: Decrypt and preview ──────────────────────────────
  const handleDecrypt = useCallback(async () => {
    if (!filePath || !passphrase) return;
    setError(null);
    setLoading(true);

    try {
      const previewData = await invoke<ImportPreview>("import_preview_export", {
        filePath,
        passphrase,
      });
      setPreview(previewData);
      setStep("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [filePath, passphrase]);

  // ── Step 2→3: Execute import ───────────────────────────────────
  const handleImport = useCallback(async () => {
    if (!filePath || !passphrase) return;
    setStep("importing");
    setError(null);

    try {
      const importResult = await vaultInvoke<ImportResult>("import_execute_export", { filePath, passphrase }, target.vaultId);
      setResult(importResult);
      setPassphrase("");
      setStep("results");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep("preview");
    }
  }, [filePath, passphrase, target.vaultId]);

  // Determine import placement description
  const placementNote = preview
    ? preview.scope === "full"
      ? "Folders and entries go in at the top level of the vault."
      : "Folders join the top-level folder with the same name, or are created."
    : null;

  const footer =
    step === "file" ? (
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={handleDecrypt} disabled={!filePath || !passphrase || !targetChosen} loading={loading} loadingLabel="Decrypting...">
          Continue
        </Button>
      </>
    ) : step === "preview" ? (
      <>
        <Button
          onClick={() => {
            setStep("file");
            setPreview(null);
            setError(null);
          }}
        >
          Back
        </Button>
        <Button variant="primary" onClick={handleImport}>
          Import {preview ? preview.entry_count : 0} entries
        </Button>
      </>
    ) : step === "results" ? (
      <Button variant="primary" onClick={onClose}>
        Done
      </Button>
    ) : null;

  return (
    <Dialog
      open
      title="Import from a Conduit export"
      width={512}
      onClose={onClose}
      closeOnEscape={canClose}
      closeOnScrim={canClose}
      hideClose={!canClose}
      footer={footer}
    >
      {step === "file" && (
        <div className="space-y-4">
          <ImportTargetField target={target} />
          <div>
            <p className={cx("mb-1", FIELD_LABEL_CLASS)}>Export file</p>
            <button
              type="button"
              onClick={handlePickFile}
              className="flex h-control w-full items-center gap-2 rounded-md border border-input-border bg-input px-2 text-left transition-colors hover:bg-hover"
            >
              <FileImportIcon size={16} className="text-ink-muted flex-shrink-0" />
              <span className={filePath ? "truncate text-ink" : "truncate text-ink-muted"}>
                {filePath ? filePath.split(/[/\\]/).pop() : "Choose .conduit-export file..."}
              </span>
            </button>
          </div>

          <FormField label="Export passphrase">
            <TextInput
              type={showPassphrase ? "text" : "password"}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter the passphrase used during export"
              onKeyDown={(e) => {
                if (e.key === "Enter" && filePath && passphrase && targetChosen) handleDecrypt();
              }}
              trailing={
                <IconButton
                  size="sm"
                  icon={showPassphrase ? "eyeOff" : "eye"}
                  label={showPassphrase ? "Hide passphrase" : "Show passphrase"}
                  onClick={() => setShowPassphrase(!showPassphrase)}
                  tabIndex={-1}
                />
              }
            />
          </FormField>

          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      )}

      {step === "preview" && preview && (
        <div className="space-y-4">
          <dl className="space-y-1">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-ink-muted">From vault</dt>
              <dd className="truncate text-ink">{preview.source_vault_name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-ink-muted">Exported</dt>
              <dd>{formatDate(preview.exported_at)}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-ink-muted">Scope</dt>
              <dd className="truncate">{preview.scope === "full" ? "Whole vault" : preview.scope_path ?? "Folder"}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <span className="flex items-center gap-1">
              <FolderIcon size={16} className="text-ink-muted" />
              {preview.folder_count} folders
            </span>
            {Object.entries(preview.entry_type_counts).map(([type, count]) => (
              <span key={type} className="flex items-center gap-1">
                <EntryTypeIcon type={type} />
                {count} {type}
              </span>
            ))}
          </div>

          {preview.folder_tree.length > 0 && (
            <div>
              <p className={cx("mb-1", FIELD_LABEL_CLASS)}>Folders</p>
              <div className="max-h-32 overflow-y-auto rounded-md bg-well p-2">
                {renderFolderTree(preview.folder_tree)}
              </div>
            </div>
          )}

          {placementNote && <Hint>{placementNote}</Hint>}

          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      )}

      {step === "importing" && <WorkingState text="Importing entries and folders..." />}

      {step === "results" && result && (
        <div className="space-y-4">
          <ResultSummary
            title="Import complete"
            counts={[
              { value: result.foldersCreated, label: "Folders created" },
              { value: result.entriesCreated, label: "Entries created" },
            ]}
          />

          {(result.credentialRefsRemapped > 0 || result.credentialRefsCleared > 0) && (
            <div className="space-y-0.5 text-meta text-ink-muted">
              {result.credentialRefsRemapped > 0 && <p>{result.credentialRefsRemapped} linked credential(s) kept</p>}
              {result.credentialRefsCleared > 0 && <p>{result.credentialRefsCleared} linked credential(s) removed because the export did not include them</p>}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

// ── Helpers ──────────────────────────────────────────────────────

function EntryTypeIcon({ type }: { type: string }) {
  const props = { size: 16, stroke: 1.5, className: "text-ink-muted" };
  switch (type) {
    case "ssh": return <TerminalIcon {...props} />;
    case "rdp": return <DesktopIcon {...props} />;
    case "vnc": return <ServerIcon {...props} />;
    case "web": return <GlobeWwwIcon {...props} />;
    case "credential": return <KeyIcon {...props} />;
    default: return <ServerIcon {...props} />;
  }
}

function renderFolderTree(folders: FolderTreeItem[]) {
  const rootFolders = folders.filter(f => !f.parent_id || !folders.some(p => p.id === f.parent_id));
  const childMap = new Map<string, FolderTreeItem[]>();
  for (const f of folders) {
    if (f.parent_id) {
      const list = childMap.get(f.parent_id) ?? [];
      list.push(f);
      childMap.set(f.parent_id, list);
    }
  }

  const renderFolder = (folder: FolderTreeItem, depth: number): JSX.Element => (
    <div key={folder.id}>
      <div className="flex h-6 items-center gap-2" style={{ paddingLeft: `${depth * 16}px` }}>
        <FolderIcon size={16} className="shrink-0 text-ink-muted" />
        <span>{folder.name}</span>
      </div>
      {(childMap.get(folder.id) ?? []).map(child => renderFolder(child, depth + 1))}
    </div>
  );

  return rootFolders.map(f => renderFolder(f, 0));
}
