import type { RdpEntryConfig, SharedFolder, RdpGlobalDefaults } from "../../../types/entry";
import { SOUND_OPTIONS } from "../../../lib/sessionOptions";
import { invoke } from "../../../lib/electron";
import DefaultableSelect from "../DefaultableSelect";
import DefaultableCheckbox from "../DefaultableCheckbox";
import { toast } from "../../common/Toast";
import { FolderIcon } from "../../../lib/icons";
import { Button, IconButton, SettingsRow, TextInput } from "../../ui";

interface ResourcesTabProps {
  config: Partial<RdpEntryConfig>;
  onChange: (config: Partial<RdpEntryConfig>) => void;
  globalDefaults: RdpGlobalDefaults;
}

export default function ResourcesTab({ config, onChange, globalDefaults }: ResourcesTabProps) {
  const update = (partial: Partial<RdpEntryConfig>) => {
    onChange({ ...config, ...partial });
  };

  const sharedFolders = config.sharedFolders ?? [];

  const addSharedFolder = async () => {
    try {
      const result = await invoke<string | null>("dialog_select_folder");
      if (!result) return;
      const name = result.split(/[\\/]/).filter(Boolean).pop() || "share";
      const folders = [...sharedFolders, { name, path: result, readOnly: false }];
      update({ sharedFolders: folders });
    } catch (err) {
      console.error("Failed to pick a shared folder:", err);
      toast.error("Could not open the folder picker");
    }
  };

  const updateSharedFolder = (index: number, partial: Partial<SharedFolder>) => {
    const folders = [...sharedFolders];
    folders[index] = { ...folders[index], ...partial };
    update({ sharedFolders: folders });
  };

  const removeSharedFolder = (index: number) => {
    const folders = sharedFolders.filter((_, i) => i !== index);
    update({ sharedFolders: folders });
  };

  return (
    <div>
      <SettingsRow
        title="Sound"
        htmlFor="entry-rdp-sound"
        control={
          <DefaultableSelect<string>
            id="entry-rdp-sound"
            width="md"
            value={config.sound}
            defaultLabel={SOUND_OPTIONS.find((o) => o.value === globalDefaults.sound)?.label ?? "Play locally"}
            options={SOUND_OPTIONS}
            onChange={(v) => update({ sound: v as "local" | "remote" | "none" })}
          />
        }
      />

      <DefaultableCheckbox
        value={config.clipboard}
        defaultValue={globalDefaults.clipboard}
        label="Clipboard sharing"
        onChange={(v) => update({ clipboard: v })}
      />

      {/* Per-entry only, so no "Default" option. */}
      <SettingsRow
        title="Shared folders"
        description={sharedFolders.length === 0 ? "Add a local folder to open it in the remote session." : undefined}
        control={
          <Button size="sm" icon="plus" onClick={addSharedFolder}>
            Add folder
          </Button>
        }
        wide
      >
        {sharedFolders.length > 0 && (
          <div className="space-y-2">
            {sharedFolders.map((folder, i) => (
              <div key={i} className="flex items-center gap-2">
                <FolderIcon size={16} className="shrink-0 text-ink-muted" />
                <div className="w-28 shrink-0">
                  <TextInput
                    value={folder.name}
                    onChange={(e) => updateSharedFolder(i, { name: e.target.value })}
                    placeholder="Share name"
                    aria-label="Share name"
                  />
                </div>
                <span className="flex-1 truncate font-mono text-meta text-ink-muted" title={folder.path}>
                  {folder.path}
                </span>
                <IconButton
                  size="sm"
                  tone="inherit"
                  icon={folder.readOnly ? "lock" : "lockOpen"}
                  label={folder.readOnly ? "Read-only (click to allow writes)" : "Read and write (click to make read-only)"}
                  onClick={() => updateSharedFolder(i, { readOnly: !folder.readOnly })}
                  className="text-ink-muted"
                />
                <IconButton size="sm" tone="danger" icon="trash" label="Remove shared folder" onClick={() => removeSharedFolder(i)} />
              </div>
            ))}
          </div>
        )}
      </SettingsRow>
    </div>
  );
}
