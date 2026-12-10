import { useId } from "react";
import {
  TerminalIcon,
  DesktopIcon,
  ServerAltIcon,
  GlobeIcon,
  KeyIcon,
  ShieldLockIcon,
  FileTextIcon,
  PlayerPlayIcon,
  NetworkIcon,
} from "../../lib/icons";
import type { IconComponent, SemanticIconName } from "../../lib/icons";
import type { EntryType } from "../../types/entry";
import type { CredentialType } from "../../types/credential";
import { COLOR_TRANSITION, cx } from "../ui/cx";

export interface TypeOption {
  type: EntryType;
  label: string;
  description: string;
  icon: IconComponent;
  /** The same glyph by name, for the popup menus. */
  iconName: SemanticIconName;
  color: string;
  /** If set, triggers a special action instead of opening the normal entry form */
  credentialType?: CredentialType;
}

export interface TypeCategory {
  label: string;
  items: TypeOption[];
}

export const ENTRY_TYPE_CATEGORIES: readonly TypeCategory[] = [
  {
    label: "Connections",
    items: [
      { type: "ssh", label: "SSH", description: "Terminal session on a server", icon: TerminalIcon, iconName: "terminal", color: "text-entry-ssh" },
      { type: "rdp", label: "RDP", description: "Remote desktop", icon: DesktopIcon, iconName: "desktop", color: "text-entry-rdp" },
      { type: "vnc", label: "VNC", description: "Screen sharing", icon: ServerAltIcon, iconName: "serverAlt", color: "text-entry-vnc" },
      { type: "web", label: "Web", description: "Web page in a tab", icon: GlobeIcon, iconName: "globe", color: "text-entry-web" },
      { type: "credential", label: "RD Gateway", description: "Gateway for remote desktops", icon: NetworkIcon, iconName: "network", color: "text-entry-rdp", credentialType: "rd_gateway" },
    ],
  },
  {
    label: "Documents",
    items: [{ type: "document", label: "Document", description: "Notes in Markdown", icon: FileTextIcon, iconName: "fileText", color: "text-entry-document" }],
  },
  {
    label: "Automation",
    items: [{ type: "command", label: "Command", description: "Run a command on this computer", icon: PlayerPlayIcon, iconName: "playerPlay", color: "text-entry-command" }],
  },
  {
    label: "Credentials",
    items: [
      { type: "credential", label: "Password", description: "Username and password", icon: KeyIcon, iconName: "key", color: "text-entry-credential", credentialType: "generic" },
      { type: "credential", label: "SSH Key", description: "Key pair and fingerprint", icon: ShieldLockIcon, iconName: "shieldLock", color: "text-entry-sshkey", credentialType: "ssh_key" },
    ],
  },
];

const TYPE_NAMES: Readonly<Record<EntryType, string>> = {
  ssh: "SSH",
  rdp: "RDP",
  vnc: "VNC",
  web: "Web",
  credential: "Password",
  document: "Document",
  command: "Command",
};

/** What the type picker calls an entry, used by the dialog's title and side bar so one thing has one name. */
export function entryTypeName(entryType: EntryType, credentialType?: string | null): string {
  if (entryType === "credential" && credentialType === "ssh_key") return "SSH Key";
  if (entryType === "credential" && credentialType === "rd_gateway") return "RD Gateway";
  return TYPE_NAMES[entryType];
}

/** Step 1 of a new entry: the type chips, grouped, on neutral tiles in their entry colors. */
export default function EntryTypeStep({ onSelect }: { onSelect: (option: TypeOption) => void }) {
  const idBase = useId();
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      {ENTRY_TYPE_CATEGORIES.map((category) => (
        <div key={category.label}>
          <p className="mb-2 px-0.5 text-meta font-semibold text-ink-muted">{category.label}</p>
          <div className="grid grid-cols-2 gap-2">
            {category.items.map((option) => {
              const TypeIcon = option.icon;
              const key = `${option.type}-${option.credentialType ?? ""}`;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={option.label}
                  aria-describedby={`${idBase}-${key}`}
                  onClick={() => onSelect(option)}
                  className={cx("flex min-h-control-lg min-w-0 items-center gap-2.5 rounded-md border border-card-border bg-well px-3 py-1.5 text-left hover:bg-hover", COLOR_TRANSITION, option.color)}
                >
                  <TypeIcon size={16} className="shrink-0" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-label font-semibold">{option.label}</span>
                    <span id={`${idBase}-${key}`} className="truncate text-meta text-ink-muted">{option.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
