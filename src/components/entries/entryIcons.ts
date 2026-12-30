import {
  TerminalIcon,
  DesktopIcon,
  ServerAltIcon,
  GlobeIcon,
  KeyIcon,
  FingerprintIcon,
  FileTextIcon,
  PlayerPlayIcon,
  FolderIcon,
  FolderOpenIcon,
  NetworkIcon,
  type IconComponent,
} from "@conduit/design-system/icons";
import type { EntryType } from "../../types/entry";
import { RD_GATEWAY_CREDENTIAL_TYPE } from "../../lib/rdpGateway";
import { resolveIcon } from "./iconRegistry";

export function getEntryIcon(
  entryType: EntryType | "folder",
  isOpen?: boolean,
  customIcon?: string | null,
  credentialType?: string | null,
): IconComponent {
  if (customIcon) {
    const resolved = resolveIcon(customIcon);
    if (resolved) return resolved;
  }
  if (entryType === "credential" && credentialType === RD_GATEWAY_CREDENTIAL_TYPE) return NetworkIcon;
  if (entryType === "credential" && credentialType === "ssh_key") return FingerprintIcon;

  switch (entryType) {
    case "ssh":
      return TerminalIcon;
    case "rdp":
      return DesktopIcon;
    case "vnc":
      return ServerAltIcon;
    case "web":
      return GlobeIcon;
    case "credential":
      return KeyIcon;
    case "document":
      return FileTextIcon;
    case "command":
      return PlayerPlayIcon;
    case "folder":
      return isOpen ? FolderOpenIcon : FolderIcon;
    default:
      return ServerAltIcon;
  }
}

export interface EntryColorResult {
  className?: string;
  style?: React.CSSProperties;
}

export function getEntryColor(
  entryType: EntryType | "folder",
  customColor?: string | null,
  credentialType?: string | null,
): EntryColorResult {
  if (customColor) {
    return { style: { color: customColor } };
  }
  if (entryType === "credential" && credentialType === RD_GATEWAY_CREDENTIAL_TYPE) return { className: "text-entry-rdp" };
  if (entryType === "credential" && credentialType === "ssh_key") return { className: "text-entry-sshkey" };

  switch (entryType) {
    case "ssh":
      return { className: "text-entry-ssh" };
    case "rdp":
      return { className: "text-entry-rdp" };
    case "vnc":
      return { className: "text-entry-vnc" };
    case "web":
      return { className: "text-entry-web" };
    case "credential":
      return { className: "text-entry-credential" };
    case "document":
      return { className: "text-entry-document" };
    case "command":
      return { className: "text-entry-command" };
    case "folder":
      return { className: "text-entry-folder" };
    default:
      return { className: "text-ink-muted" };
  }
}
