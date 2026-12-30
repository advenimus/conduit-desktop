import { useId } from "react";
import {
  TerminalIcon,
  DesktopIcon,
  ServerAltIcon,
  GlobeIcon,
  KeyIcon,
  FingerprintIcon,
  FileTextIcon,
  PlayerPlayIcon,
  NetworkIcon,
  type IconComponent,
  type SemanticIconName,
} from "@conduit/design-system/icons";
import type { EntryType } from "../../types/entry";
import type { CredentialType } from "../../types/credential";
import { ListRow, SECTION_LABEL_CLASS, cx } from "@conduit/design-system";
import EntryTypeChip from "./EntryTypeChip";

export interface TypeOption {
  type: EntryType;
  label: string;
  description: string;
  icon: IconComponent;
  /** The same glyph by name, for the popup menus. */
  iconName: SemanticIconName;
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
      { type: "ssh", label: "SSH", description: "Terminal session on a server", icon: TerminalIcon, iconName: "terminal" },
      { type: "rdp", label: "RDP", description: "Remote desktop", icon: DesktopIcon, iconName: "desktop" },
      { type: "vnc", label: "VNC", description: "Screen sharing", icon: ServerAltIcon, iconName: "serverAlt" },
      { type: "web", label: "Web", description: "Web page in a tab", icon: GlobeIcon, iconName: "globe" },
      { type: "credential", label: "RD Gateway", description: "Gateway for remote desktops", icon: NetworkIcon, iconName: "network", credentialType: "rd_gateway" },
    ],
  },
  {
    label: "Documents",
    items: [{ type: "document", label: "Document", description: "Notes in Markdown", icon: FileTextIcon, iconName: "fileText" }],
  },
  {
    label: "Automation",
    items: [{ type: "command", label: "Command", description: "Run a command on this computer", icon: PlayerPlayIcon, iconName: "playerPlay" }],
  },
  {
    label: "Credentials",
    items: [
      { type: "credential", label: "Password", description: "Username and password", icon: KeyIcon, iconName: "key", credentialType: "generic" },
      { type: "credential", label: "SSH key", description: "Key pair and fingerprint", icon: FingerprintIcon, iconName: "fingerprint", credentialType: "ssh_key" },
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

/** What the dialog title calls the entry: a thing that is a noun on its own ("password") drops "entry"; a protocol keeps it ("SSH entry"). */
export function entryTitleNoun(entryType: EntryType, credentialType?: string | null): string {
  if (entryType === "credential" && credentialType === "ssh_key") return "SSH key";
  if (entryType === "credential" && credentialType === "rd_gateway") return "RD Gateway";
  return TITLE_NOUNS[entryType];
}

const TITLE_NOUNS: Readonly<Record<EntryType, string>> = {
  ssh: "SSH entry",
  rdp: "RDP entry",
  vnc: "VNC entry",
  web: "web entry",
  credential: "password",
  document: "document",
  command: "command",
};

/** Step 1 of a new entry: the types as rows in two columns, grouped, each with the chip its entries will have. */
export default function EntryTypeStep({ onSelect }: { onSelect: (option: TypeOption) => void }) {
  const idBase = useId();
  return (
    <div className="mt-1 min-h-0 flex-1 space-y-4 overflow-y-auto border-t border-hairline px-1 pb-2 pt-3">
      {ENTRY_TYPE_CATEGORIES.map((category) => (
        <div key={category.label}>
          <p className={cx("mb-1 px-3", SECTION_LABEL_CLASS)}>{category.label}</p>
          <div className="grid grid-cols-2 gap-x-2">
            {category.items.map((option) => {
              const key = `${option.type}-${option.credentialType ?? ""}`;
              return (
                <ListRow
                  key={key}
                  aria-label={option.label}
                  aria-describedby={`${idBase}-${key}`}
                  leading={<EntryTypeChip entry={{ entry_type: option.type, credential_type: option.credentialType ?? null, icon: null, color: null }} />}
                  description={<span id={`${idBase}-${key}`}>{option.description}</span>}
                  onClick={() => onSelect(option)}
                >
                  {option.label}
                </ListRow>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
