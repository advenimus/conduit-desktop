import { useState, useCallback } from "react";
import { invoke } from "../../lib/electron";
import { BusyState, Button, Dialog, DialogBody, DialogFooter, DialogHeader, cx } from "@conduit/design-system";
import { vaultInvoke } from "../../lib/vaultInvoke";
import ImportTargetField from "./ImportTargetField";
import { useImportTarget } from "./importTarget";
import {
  PreviewList,
  PreviewSummary,
  ResultsList,
  ResultsSummary,
  SelectStep,
  groupByFolder,
  type DuplicateStrategy,
  type ImportPreviewEntry,
  type ImportResult,
} from "./ImportSteps";

type Step = "select" | "preview" | "importing" | "results";

interface Props {
  onClose: () => void;
}

export default function ImportDialog({ onClose }: Props) {
  const [step, setStep] = useState<Step>("select");
  const [filePath, setFilePath] = useState<string | null>(null);
  const [previewEntries, setPreviewEntries] = useState<ImportPreviewEntry[]>([]);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState(false);
  const target = useImportTarget();

  const canClose = step !== "importing";

  // ── Step 1: Pick file ───────────────────────────────────────────
  const handlePickFile = useCallback(async () => {
    try {
      const path = await invoke<string | null>("import_pick_rdm_file");
      if (!path) return;
      setFilePath(path);
      setError(null);
      setLoading(true);

      const entries = await vaultInvoke<ImportPreviewEntry[]>("import_parse_rdm", { filePath: path }, target.vaultId);

      setPreviewEntries(entries);
      setStep("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [target.vaultId]);

  // ── Step 2: Execute import ──────────────────────────────────────
  const handleImportClick = useCallback(() => {
    const dupeCount = previewEntries.filter((e) => e.isDuplicate).length;
    if (dupeCount > 0) {
      setDuplicatePrompt(true);
    } else {
      doImport();
    }
  }, [previewEntries]);

  const doImport = useCallback(async (strategy?: DuplicateStrategy) => {
    if (!filePath) return;
    setDuplicatePrompt(false);
    setStep("importing");
    setError(null);

    try {
      const importResult = await vaultInvoke<ImportResult>("import_execute_rdm", { filePath, duplicateStrategy: strategy }, target.vaultId);
      setResult(importResult);
      setStep("results");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep("preview");
    }
  }, [filePath, target.vaultId]);

  // ── Step 3: Save log ────────────────────────────────────────────
  const handleSaveLog = useCallback(async () => {
    if (!result) return;
    try {
      await invoke("import_save_log", { result });
    } catch {
      // User cancelled save dialog
    }
  }, [result]);

  // ── Computed counts ─────────────────────────────────────────────
  const readyCount = previewEntries.filter((e) => e.status === "ready").length;
  const decryptFailedCount = previewEntries.filter((e) => e.status === "decrypt-failed").length;
  const unsupportedCount = previewEntries.filter((e) => e.status === "unsupported").length;
  const tierLimitCount = previewEntries.filter((e) => e.status === "tier-limit").length;
  const duplicateCount = previewEntries.filter((e) => e.isDuplicate).length;

  // Group entries by folder path for preview
  const groupedEntries = groupByFolder(previewEntries);

  const importCount = readyCount + decryptFailedCount + duplicateCount;

  const hasList = step === "preview" || step === "results";

  const footer =
    step === "select" ? (
      <Button onClick={onClose}>Cancel</Button>
    ) : step === "preview" && !duplicatePrompt ? (
      <>
        <Button onClick={() => { setStep("select"); setPreviewEntries([]); setDuplicatePrompt(false); }}>
          Back
        </Button>
        <Button variant="primary" onClick={handleImportClick} disabled={importCount === 0}>
          Import {importCount} {importCount === 1 ? "entry" : "entries"}
        </Button>
      </>
    ) : step === "results" ? (
      <>
        <Button onClick={handleSaveLog}>Save log</Button>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    ) : null;

  return (
    <Dialog
      open
      title="Import from Remote Desktop Manager"
      onClose={onClose}
      closeOnEscape={canClose}
      closeOnScrim={canClose}
      hideClose={!canClose}
      width={672}
      layout="custom"
    >
      <DialogHeader />
      {step === "preview" && (
        <PreviewSummary
          readyCount={readyCount}
          decryptFailedCount={decryptFailedCount}
          unsupportedCount={unsupportedCount}
          tierLimitCount={tierLimitCount}
          duplicateCount={duplicateCount}
          duplicatePrompt={duplicatePrompt}
          onDuplicateStrategy={(s) => doImport(s)}
          error={error}
        />
      )}

      {step === "results" && result && <ResultsSummary result={result} />}

      {hasList ? (
        // The list scrolls between two lines; what is said about it and the buttons stay.
        <div className={cx("flex max-h-[45vh] min-h-0 flex-col border-t border-hairline", footer && "border-b")}>
          <DialogBody divided>
            {step === "preview" && <PreviewList groupedEntries={groupedEntries} />}
            {step === "results" && result && <ResultsList result={result} />}
          </DialogBody>
        </div>
      ) : (
        <DialogBody>
          {step === "select" && (
            <div className="space-y-4">
              <ImportTargetField target={target} disabled={loading} />
              <SelectStep
                filePath={filePath}
                onPickFile={handlePickFile}
                loading={loading}
                error={error}
                disabled={target.vaultId === null}
              />
            </div>
          )}
          {step === "importing" && <BusyState text="Importing entries..." />}
        </DialogBody>
      )}
      {footer && <DialogFooter divided={hasList}>{footer}</DialogFooter>}
    </Dialog>
  );
}
