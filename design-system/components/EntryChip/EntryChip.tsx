import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { FLAT_PLATE, PLATE } from "../shared/surfaces";

export type EntryChipType = "ssh" | "rdp" | "vnc" | "web" | "credential" | "sshkey" | "document" | "command";

/** "sm" (22px) in a tree, "md" (24px) in lists and cards, "lg" (44px) beside a page's title. */
export type EntryChipSize = "sm" | "md" | "lg";

export interface EntryChipProps extends Omit<ComponentPropsWithRef<"span">, "children" | "color"> {
  /** The entry's type, which brings its drawing and color. Without one it is a plain terminal, such as a shell on this computer. */
  type?: EntryChipType;
  /** The drawing set on the entry. It wins over the type's. */
  icon?: IconSource;
  /** The color set on the entry, as CSS. It wins over the type's. */
  color?: string;
  size?: EntryChipSize;
  /** A session of the entry is open: a green dot on the corner. */
  live?: boolean;
  /** Without the shadow: for a vault's tree, where hundreds scroll by and the shadow is hardly seen. */
  flat?: boolean;
  /** A session is being opened right now: a line moves around the edge. Only the large chip shows it. */
  connecting?: boolean;
  /** What the chip says that the words beside it do not, such as "Connected". Without it, screen readers skip the chip. */
  title?: string;
}

const LOOK: Readonly<Record<EntryChipType | "none", { icon: IconSource; color: string }>> = {
  ssh: { icon: "terminal", color: "text-entry-ssh" },
  rdp: { icon: "desktop", color: "text-entry-rdp" },
  vnc: { icon: "serverAlt", color: "text-entry-vnc" },
  web: { icon: "globe", color: "text-entry-web" },
  credential: { icon: "key", color: "text-entry-credential" },
  sshkey: { icon: "fingerprint", color: "text-entry-sshkey" },
  document: { icon: "fileText", color: "text-entry-document" },
  command: { icon: "playerPlay", color: "text-entry-command" },
  none: { icon: "terminal", color: "text-ink-muted" },
};

const BOX: Readonly<Record<EntryChipSize, string>> = {
  sm: "size-chip rounded",
  md: "size-chip-lg rounded-chip",
  lg: "size-11 rounded-lg",
};

const DRAWING: Readonly<Record<EntryChipSize, number>> = { sm: 16, md: 16, lg: 24 };

const DOT: Readonly<Record<EntryChipSize, string>> = {
  sm: "-right-0.75 -bottom-0.75 size-1.75",
  md: "-right-0.75 -bottom-0.75 size-1.75",
  lg: "-right-1 -bottom-1 size-2.5",
};

// The dot stands in a round notch cut out of the chip, so whatever the chip lies on shows around it: a hovered or a
// selected row too. The mask is 4px larger than the chip on every side, or it would cut off the chip's shadow.
const NOTCH: Readonly<Record<EntryChipSize, string>> = {
  sm: "[mask-image:radial-gradient(circle_at_calc(100%-4.5px)_calc(100%-4.5px),transparent_5.25px,black_5.75px)]",
  md: "[mask-image:radial-gradient(circle_at_calc(100%-4.5px)_calc(100%-4.5px),transparent_5.25px,black_5.75px)]",
  lg: "[mask-image:radial-gradient(circle_at_calc(100%-5px)_calc(100%-5px),transparent_7.25px,black_7.75px)]",
};

/** The bright end of a turning disc, seen only through the chip's own edge. */
function ConnectingLine() {
  return (
    <span data-connecting="" className="absolute inset-0 overflow-hidden rounded-lg p-0.5 [mask:linear-gradient(black,black)_content-box_exclude,linear-gradient(black,black)] motion-reduce:hidden">
      <span className="absolute -inset-1/2 animate-spin bg-conic from-transparent from-65% to-progress forced-colors:to-[Highlight] forced-colors:forced-color-adjust-none" />
    </span>
  );
}

/** A small square with the drawing of an entry's type in its color. */
export function EntryChip({ type, icon, color, size = "md", live = false, connecting = false, flat = false, title, className, ...rest }: EntryChipProps) {
  const look = LOOK[type ?? "none"];
  const plate = (
    <span className={cx("flex shrink-0 items-center justify-center", BOX[size], flat ? FLAT_PLATE : PLATE)}>
      <IconSlot icon={icon ?? look.icon} size={DRAWING[size]} className={color ? undefined : look.color} style={color ? { color } : undefined} />
    </span>
  );
  return (
    <span
      {...(title ? { role: "img", "aria-label": title, title } : { "aria-hidden": true })}
      className={cx("relative flex shrink-0", className)}
      {...rest}
    >
      {live ? <span className={cx("-m-1 p-1", NOTCH[size])}>{plate}</span> : plate}
      {live && <span data-live="" className={cx("absolute rounded-full bg-live forced-colors:bg-[CanvasText]", DOT[size])} />}
      {connecting && size === "lg" && <ConnectingLine />}
    </span>
  );
}
