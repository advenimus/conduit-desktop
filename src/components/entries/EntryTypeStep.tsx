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
import { ListRow, SECTION_LABEL_CLASS, cx } from "../ui";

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
      { type: "credential", label: "SSH key", description: "Key pair and fingerprint", icon: ShieldLockIcon, iconName: "shieldLock", color: "text-entry-sshkey", credentialType: "ssh_key" },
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
  if (entryType === "credential" && credentialType === "ssh_key") return "SSH key";
  if (entryType === "credential" && credentialType === "rd_gateway") return "RD Gateway";
  return TYPE_NAMES[entryType];
}

/** Step 1 of a new entry: the types as plain rows in two columns, grouped; the entry hue is on the glyph only. */
export default function EntryTypeStep({ onSelect }: { onSelect: (option: TypeOption) => void }) {
  const idBase = useId();
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      {ENTRY_TYPE_CATEGORIES.map((category) => (
        <div key={category.label}>
          <p className={cx("mb-1 px-3", SECTION_LABEL_CLASS)}>{category.label}</p>
          <div className="grid grid-cols-2 gap-x-2">
            {category.items.map((option) => {
              const TypeIcon = option.icon;
              const key = `${option.type}-${option.credentialType ?? ""}`;
              return (
                <ListRow
                  key={key}
                  aria-label={option.label}
                  aria-describedby={`${idBase}-${key}`}
                  leading={<TypeIcon size={16} className={cx("shrink-0", option.color)} />}
                  description={<span id={`${idBase}-${key}`}>{option.description}</span>}
                  onClick={() => onSelect(option)}
                >
                  <span className="text-ink">{option.label}</span>
                </ListRow>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
