import { useState } from "react";
import { syncApi } from "../../lib/sync-api";
import { errorText } from "../../lib/errorText";
import { useSyncStore } from "../../stores/syncStore";
import { useEntryStore } from "../../stores/entryStore";
import { toast } from "../common/Toast";
import type { ConflictItem, ResolveRequest } from "../../types/sync";
import ConflictFieldRow from "./ConflictFieldRow";
import { Button, FIELD_LABEL_CLASS, Radio, TextInput, cx } from "@conduit/design-system";
import { InlineError } from "./PasswordFields";
import ReviewBlock from "./ReviewBlock";
import {
  appearanceRequest,
  canUseVersion,
  cycleText,
  editDeleteText,
  folderDeleteText,
  initialAppearanceSelections,
  isCodeValue,
  isWordsOnly,
  versionCaption,
  versionText,
} from "./conflict-logic";

type Item<K extends ConflictItem["kind"]> = Extract<ConflictItem, { kind: K }>;

async function runResolve(request: ResolveRequest, success: string): Promise<void> {
  try {
    await useSyncStore.getState().resolve(request);
    toast.success(success);
  } catch (err) {
    toast.error("Could not save your choice", errorText(err, "Try again."));
  }
}

function AppearanceView({ item }: { item: Item<"appearance"> }) {
  const [selections, setSelections] = useState(() => initialAppearanceSelections(item));
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    try {
      await useSyncStore.getState().resolveGroup(appearanceRequest(item, selections));
      toast.success("Appearance resolved");
    } catch (err) {
      toast.error("Could not save your choice", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };
  const later = () => void useSyncStore.getState().snooze(item.snoozeKey).catch((err) => toast.error("Could not snooze", errorText(err, "Try again.")));
  return (
    <ReviewBlock title="Appearance">
      <p className="text-meta text-ink-muted">Keep newest is selected. Change any choice, then Apply.</p>
      {item.fields.map((f) => (
        <div key={f.key.reg} className="space-y-1">
          <p className={FIELD_LABEL_CLASS}>{f.label}</p>
          {f.versions.filter(canUseVersion).map((v) => (
            <Radio
              key={v.id}
              value={v.id}
              name={`${item.snoozeKey}-${f.key.reg}`}
              checked={selections[f.key.reg] === v.id}
              onChange={() => setSelections({ ...selections, [f.key.reg]: v.id })}
              className="w-full"
            >
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <span className={cx("min-w-0 wrap-anywhere", isWordsOnly(f, v) ? "text-ink-muted" : cx("text-ink", isCodeValue(f) && "font-mono"))}>{versionText(f, v)}</span>
                <span className="text-meta text-ink-muted tabular-nums">{versionCaption(v)}</span>
              </span>
            </Radio>
          ))}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void apply()}>Apply</Button>
        <Button size="sm" disabled={busy} onClick={later}>Decide later</Button>
      </div>
    </ReviewBlock>
  );
}

function EditDeleteView({ item }: { item: Item<"edit-delete"> }) {
  return (
    <ReviewBlock title="Deleted and edited">
      <p className="text-body text-ink-secondary wrap-break-word">{editDeleteText(item)}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => void runResolve({ kind: "edit-delete", row: item.row, choice: "keep" }, "Item kept.")}>Keep item</Button>
        <Button size="sm" onClick={() => void runResolve({ kind: "edit-delete", row: item.row, choice: "delete" }, "Item deleted.")}>Delete item</Button>
      </div>
    </ReviewBlock>
  );
}

function FolderDeleteView({ item, title }: { item: Item<"folder-delete">; title: string }) {
  const choose = (choice: "keep-with-changed" | "delete-all" | "restore-all", done: string) =>
    void runResolve({ kind: "folder-delete", folder: item.folder, choice }, done);
  return (
    <ReviewBlock title="Folder deleted">
      <p className="text-body text-ink-secondary wrap-break-word">{folderDeleteText(item, title)}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => choose("keep-with-changed", "Folder kept with changed items.")}>Keep folder with changed items</Button>
        <Button size="sm" onClick={() => choose("delete-all", "Folder deleted.")}>Delete folder and items</Button>
        <Button size="sm" onClick={() => choose("restore-all", "Folder restored.")}>Restore everything in folder</Button>
      </div>
    </ReviewBlock>
  );
}

function useRowNames(tbl: 1 | 2, rowIds: readonly string[]): string[] {
  const entries = useEntryStore((s) => s.entries);
  const folders = useEntryStore((s) => s.folders);
  return rowIds.map((id) => (tbl === 2 ? folders.find((f) => f.id === id)?.name : entries.find((e) => e.id === id)?.name) ?? "an item");
}

function CycleView({ item }: { item: Item<"cycle"> }) {
  const names = useRowNames(item.tbl, item.rowIds);
  const [a, b] = item.rowIds;
  const request = (choice: Extract<ResolveRequest, { kind: "cycle" }>["choice"]): ResolveRequest => ({ kind: "cycle", tbl: item.tbl, rowIds: item.rowIds, choice });
  return (
    <ReviewBlock title="Moved into each other">
      <p className="text-body text-ink-secondary wrap-break-word">{cycleText(item, names)}</p>
      <div className="flex flex-wrap gap-2">
        {a && b && item.rowIds.length === 2 && (
          <>
            <Button size="sm" onClick={() => void runResolve(request({ kind: "put-under", child: a, parent: b }), "Moved.")}>Put {names[0]} in {names[1]}</Button>
            <Button size="sm" onClick={() => void runResolve(request({ kind: "put-under", child: b, parent: a }), "Moved.")}>Put {names[1]} in {names[0]}</Button>
          </>
        )}
        <Button size="sm" variant="primary" onClick={() => void runResolve(request({ kind: "all-root" }), "Moved to the top level.")}>All at top level</Button>
      </div>
    </ReviewBlock>
  );
}

function UndecryptableView({ item }: { item: Item<"undecryptable"> }) {
  const field = item.field;
  const locked = field.versions.find((v) => v.undecryptable) ?? null;
  const [oldPassword, setOldPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recover = async () => {
    if (!locked) return;
    setError(null);
    try {
      const res = await syncApi.recoverUndecryptable(field.key, locked.id, oldPassword);
      if (!res.ok) {
        setError("That password didn't work.");
        return;
      }
      toast.success(`${field.label} recovered`);
      await useSyncStore.getState().loadConflicts();
    } catch (err) {
      setError(errorText(err, "Could not recover the value."));
    }
  };
  const who = locked ? versionCaption(locked) : "another device";
  return (
    <ReviewBlock title={field.label}>
      <p className="text-body text-ink-secondary wrap-break-word">A value saved on {who} used your old master password.</p>
      {asking && (
        <TextInput
          type="password"
          value={oldPassword}
          onChange={(e) => setOldPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && oldPassword.length > 0) void recover();
          }}
          placeholder="Old master password"
          autoFocus
        />
      )}
      <InlineError message={error} />
      <div className="flex flex-wrap gap-2">
        {asking ? (
          <Button size="sm" variant="primary" disabled={oldPassword.length === 0} onClick={() => void recover()}>Recover</Button>
        ) : (
          <Button size="sm" variant="primary" onClick={() => setAsking(true)}>Enter old password</Button>
        )}
        <Button size="sm" onClick={() => void runResolve({ kind: "undecryptable-discard", key: field.key }, "Value discarded.")}>Discard</Button>
      </div>
    </ReviewBlock>
  );
}

/** One conflict item of a group, by kind. */
export default function ConflictItemView({ item, title }: { item: ConflictItem; title: string }) {
  switch (item.kind) {
    case "field":
      return <ConflictFieldRow field={item.field} itemTitle={title} />;
    case "appearance":
      return <AppearanceView item={item} />;
    case "edit-delete":
      return <EditDeleteView item={item} />;
    case "folder-delete":
      return <FolderDeleteView item={item} title={title} />;
    case "cycle":
      return <CycleView item={item} />;
    case "undecryptable":
      return <UndecryptableView item={item} />;
    case "epoch":
      return (
        <ReviewBlock title="Master password">
          <p className="text-body text-ink-secondary">The master password was changed on two devices. Conduit asks you to choose when syncing.</p>
        </ReviewBlock>
      );
  }
}
