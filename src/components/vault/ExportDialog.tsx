import { useState, useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { invoke } from "../../lib/electron";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { useVaultStore } from "../../stores/vaultStore";
import { useImportTarget } from "../import/importTarget";
import { Button, Callout, Card, cx, Dialog, EmptyState, Fact, FactList, FIELD_LABEL_CLASS, FormField, Hint, IconButton, ListRow, Radio, RadioGroup, Select, TextInput, TREE_INDENT_PX } from "@conduit/design-system";
import { ResultSummary, WorkingState } from "./TransferStates";
import { vaultInvoke } from "../../lib/vaultInvoke";
import { titleWhenCut } from "../../lib/cutTitle";

type Step = "configure" | "exporting" | "complete";

interface Props {
  onClose: () => void;
}

export default function ExportDialog({ onClose }: Props) {
  const [step, setStep] = useState<Step>("configure");
  const [scope, setScope] = useState<"full" | "folder">("full");
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultCounts, setResultCounts] = useState<{ folderCount: number; entryCount: number } | null>(null);
  const [outputPath, setOutputPath] = useState<string | null>(null);

  // Which vault: the only open one, or the one the user picks (as Import asks where to import).
  const source = useImportTarget();
  const sourceId = source.vaultId ?? null;
  const sourceName = source.choices.find((c) => c.id === sourceId)?.label ?? null;
  const frontId = useVaultStore((s) => s.activeVaultId);
  const lists = useEntryStore(useShallow((s) => ({ entries: s.entries, hiddenEntries: s.hiddenEntries, folders: s.folders, byVault: s.byVault, shownVaultId: s.shownVaultId })));
  const folders = useMemo(() => (sourceId === null ? [] : vaultEntriesOf(lists, sourceId, frontId).folders), [lists, sourceId, frontId]);

  const canClose = step !== "exporting";
  const passphraseMismatch = confirmPassphrase.length > 0 && passphrase !== confirmPassphrase;
  const passphraseWeak = passphrase.length > 0 && passphrase.length < 8;
  const canExport =
    sourceId !== null &&
    passphrase.length >= 8 &&
    passphrase === confirmPassphrase &&
    (scope === "full" || selectedFolderIds.size > 0);

  const toggleFolder = useCallback((folderId: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }, []);

  const handleExport = useCallback(async () => {
    if (!canExport) return;
    setError(null);

    try {
      // Pick save location
      const path = await invoke<string | null>("export_pick_file");
      if (!path) return;

      setStep("exporting");
      setOutputPath(path);

      const result = await vaultInvoke<{ folderCount: number; entryCount: number }>(
        "export_execute",
        { scope, folderIds: scope === "folder" ? [...selectedFolderIds] : undefined, passphrase, outputPath: path },
        sourceId,
      );

      setResultCounts(result);
      setPassphrase("");
      setConfirmPassphrase("");
      setStep("complete");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep("configure");
    }
  }, [canExport, scope, selectedFolderIds, passphrase, sourceId]);

  // Build folder tree for picker
  const folderTree = useMemo(() => buildFolderTree(folders), [folders]);

  const footer =
    step === "configure" ? (
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={handleExport} disabled={!canExport}>
          Export
        </Button>
      </>
    ) : step === "complete" ? (
      <Button variant="primary" onClick={onClose}>
        Done
      </Button>
    ) : null;

  return (
    <Dialog
      open
      title="Export vault"
      width={448}
      onClose={onClose}
      closeOnEscape={canClose}
      closeOnScrim={canClose}
      hideClose={!canClose}
      footer={footer}
    >
      {step === "configure" && (
        <div className="space-y-4">
          {source.asks ? (
            <FormField label="Export from" description="More than one vault is open.">
              <Select
                aria-label="Export from"
                value={sourceId ?? ""}
                onChange={(e) => {
                  source.choose(e.target.value || null);
                  setSelectedFolderIds(new Set());
                }}
              >
                <option value="">Choose a vault</option>
                {source.choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : (
            sourceName && <p data-cv-export-source="">Exporting from <span className="text-ink">{sourceName}</span></p>
          )}
          <div>
            <p id="export-scope-label" className={cx("mb-1", FIELD_LABEL_CLASS)}>
              What to export
            </p>
            <Card inset="none">
              <div className="p-3">
                <RadioGroup aria-labelledby="export-scope-label" name="scope" value={scope} onChange={setScope}>
                  <Radio value="full">Whole vault</Radio>
                  <Radio value="folder">Chosen folders</Radio>
                </RadioGroup>
              </div>

              {scope === "folder" && (
                <div className="border-t border-hairline">
                  <p className={cx("px-3 pt-2", FIELD_LABEL_CLASS)}>
                    Folders <span className="ml-1 font-normal text-ink-muted tabular-nums">{selectedFolderIds.size} selected</span>
                  </p>
                  <div className="max-h-50 overflow-y-auto p-1">
                    {folderTree.length > 0 ? (
                      folderTree.map((node) => (
                        <FolderPickerNode
                          key={node.id}
                          node={node}
                          depth={0}
                          selectedIds={selectedFolderIds}
                          onToggle={toggleFolder}
                        />
                      ))
                    ) : (
                      <EmptyState compact title={sourceId === null ? "Choose a vault first" : "No folders in this vault"} />
                    )}
                  </div>
                </div>
              )}
            </Card>
          </div>

          <FormField
            label="Export passphrase"
            description={passphraseWeak ? <span className="text-warning">Passphrase should be at least 8 characters.</span> : undefined}
          >
            <TextInput
              type={showPassphrase ? "text" : "password"}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter a passphrase to encrypt the export"
              autoFocus={scope === "full"}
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

          <FormField label="Confirm passphrase" error={passphraseMismatch ? "Passphrases do not match" : undefined}>
            <TextInput
              type={showPassphrase ? "text" : "password"}
              value={confirmPassphrase}
              onChange={(e) => setConfirmPassphrase(e.target.value)}
              placeholder="Re-enter passphrase"
              invalid={passphraseMismatch}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canExport) handleExport();
              }}
            />
          </FormField>

          <Hint>Anyone who imports the file needs this passphrase, and it cannot be recovered.</Hint>

          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      )}

      {step === "exporting" && <WorkingState text="Exporting and encrypting vault data..." />}

      {step === "complete" && resultCounts && (
        <div className="space-y-4">
          <ResultSummary
            title="Export complete"
            counts={[
              { value: resultCounts.folderCount, label: "Folders" },
              { value: resultCounts.entryCount, label: "Entries" },
            ]}
          />

          {outputPath && (
            <FactList layout="above">
              <Fact label="Saved to" mono>
                {outputPath}
              </Fact>
            </FactList>
          )}
        </div>
      )}
    </Dialog>
  );
}

// ── Folder tree picker ──────────────────────────────────────────────

interface FolderTreeNode {
  id: string;
  name: string;
  children: FolderTreeNode[];
}

function buildFolderTree(
  folders: Array<{ id: string; name: string; parent_id: string | null }>,
): FolderTreeNode[] {
  const childMap = new Map<string | null, typeof folders>();
  for (const f of folders) {
    const key = f.parent_id ?? null;
    const list = childMap.get(key) ?? [];
    list.push(f);
    childMap.set(key, list);
  }

  const build = (parentId: string | null): FolderTreeNode[] => {
    const children = childMap.get(parentId) ?? [];
    return children
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({
        id: f.id,
        name: f.name,
        children: build(f.id),
      }));
  };

  return build(null);
}

/** Beside the row, so a click on it folds and never ticks. A folder with nothing in it keeps its place free. */
const ARROW_INSET_PX = 4;

function FolderPickerNode({
  node,
  depth,
  selectedIds,
  onToggle,
}: {
  node: FolderTreeNode;
  depth: number;
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(depth < 1);
  const isSelected = selectedIds.has(node.id);
  const hasChildren = node.children.length > 0;

  return (
    <div>
      <div className="flex items-center" style={{ paddingLeft: ARROW_INSET_PX + depth * TREE_INDENT_PX }}>
        {hasChildren ? (
          <IconButton
            size="sm"
            icon={expanded ? "chevronDown" : "chevronRight"}
            label={expanded ? "Collapse" : "Expand"}
            onClick={() => setExpanded(!expanded)}
          />
        ) : (
          <span className="size-6 shrink-0" />
        )}
        <ListRow checked={isSelected} onCheckedChange={() => onToggle(node.id)} className="flex-1">
          <span className="block truncate" onPointerEnter={titleWhenCut}>
            {node.name}
          </span>
        </ListRow>
      </div>
      {expanded && hasChildren && (
        <div>
          {node.children.map((child) => (
            <FolderPickerNode
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedIds={selectedIds}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}
