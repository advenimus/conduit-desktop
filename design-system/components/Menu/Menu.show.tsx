import { useRef, useState, type ReactNode } from "react";
import { forced, Labeled, Row, type Show } from "../../catalogue/show";
import { cx } from "../shared/cx";
import { IconSlot } from "../shared/IconSlot";
import { FLOATING } from "../shared/surfaces";
import { Button } from "../Button/Button";
import { Popover } from "../Popover/Popover";
import { Menu, MenuHeader, MenuItem, MenuSeparator } from "./Menu";

const noop = () => {};
const MORE = <IconSlot icon="chevronRight" size={12} />;

/** The popover's look without its behavior, so several menus fit on one page and none takes the focus. */
function Still({ label, children, className = "w-60", menuClassName }: { label: string; children: ReactNode; className?: string; menuClassName?: string }) {
  return (
    <div className={cx(FLOATING, className)}>
      <Menu aria-label={label} autoFocus={false} className={menuClassName}>
        {children}
      </Menu>
    </div>
  );
}

function States() {
  return (
    <Row className="items-start gap-6">
      <Labeled label="Rest, shortcuts, a red item">
        <Still label="Vault">
          <MenuHeader>Acme Infrastructure</MenuHeader>
          <MenuItem icon="plus" end="⌘E" onSelect={noop}>
            New entry
          </MenuItem>
          <MenuItem icon="folderPlus" end="⌘⇧N" onSelect={noop}>
            New folder
          </MenuItem>
          <MenuItem icon="lock" end="⌘⇧L" onSelect={noop}>
            Lock all vaults
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={noop}>
            Remove vault
          </MenuItem>
        </Still>
      </Labeled>
      <Labeled label="Pointer or keyboard, and off">
        <Still label="Message">
          <MenuItem icon="copy" onSelect={noop}>
            Copy text
          </MenuItem>
          <MenuItem icon="pencil" onSelect={noop} {...forced("focus")}>
            Edit and resend
          </MenuItem>
          <MenuItem icon="history" onSelect={noop} disabled title="Wait for the reply to end">
            Rewind to here
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={noop} {...forced("focus")}>
            Delete
          </MenuItem>
        </Still>
      </Labeled>
      <Labeled label="Ticked">
        <Still label="Kind">
          <MenuHeader>Kind</MenuHeader>
          <MenuItem role="menuitemradio" checked icon="fileText" onSelect={noop}>
            How-to
          </MenuItem>
          <MenuItem role="menuitemradio" checked={false} icon="infoCircle" onSelect={noop}>
            Reference
          </MenuItem>
          <MenuItem role="menuitemradio" checked={false} icon="alertTriangle" onSelect={noop}>
            Known issue
          </MenuItem>
        </Still>
      </Labeled>
    </Row>
  );
}

function TwoLines() {
  return (
    <Row className="items-start gap-6">
      <Labeled label="One of a set, and one that is locked">
        <Still label="Approval mode" className="w-fit" menuClassName="w-72">
          <MenuItem role="menuitemradio" checked={false} description="Every action needs your OK, even looking." onSelect={noop}>
            Ask
          </MenuItem>
          <MenuItem role="menuitemradio" checked description="Looking is free. Changing things needs your OK." onSelect={noop} {...forced("focus")}>
            Ask for changes
          </MenuItem>
          <MenuItem aria-label="Full auto, locked" description="Locked. Allow it in Settings, Chats and agents." end={<IconSlot icon="lock" />} onSelect={noop}>
            <span className="text-ink-muted">Full auto</span>
          </MenuItem>
        </Still>
      </Labeled>
      <Labeled label="Beside items of one line">
        <Still label="Model" className="w-fit" menuClassName="w-72">
          <MenuHeader>Claude</MenuHeader>
          <MenuItem role="menuitemradio" checked description="Most capable, for complex work" onSelect={noop}>
            Opus
          </MenuItem>
          <MenuItem role="menuitemradio" checked={false} description="Fastest, for quick answers" disabled onSelect={noop}>
            Haiku
          </MenuItem>
          <MenuSeparator />
          <MenuItem aria-haspopup="menu" aria-expanded={false} keepOpen end={MORE} onSelect={noop}>
            Effort
          </MenuItem>
        </Still>
      </Labeled>
      <Labeled label="With a drawing">
        <Still label="Export" className="w-fit" menuClassName="w-72">
          <MenuItem icon="lock" description="Only someone with the passphrase can open it." onSelect={noop}>
            Encrypted file
          </MenuItem>
          <MenuItem icon="fileText" description="Anyone who has the file can read every password in it." onSelect={noop}>
            Plain text
          </MenuItem>
        </Still>
      </Labeled>
    </Row>
  );
}

function SideMenu() {
  return (
    <Row className="items-start gap-0.5">
      <Still label="Entry">
        <MenuItem icon="playerPlay" onSelect={noop}>
          Open session
        </MenuItem>
        <MenuItem icon="externalLink" aria-haspopup="menu" aria-expanded keepOpen end={MORE} onSelect={noop}>
          Open with
        </MenuItem>
        <MenuItem icon="copy" aria-haspopup="menu" aria-expanded={false} keepOpen end={MORE} onSelect={noop}>
          Copy
        </MenuItem>
        <MenuItem icon="pencil" onSelect={noop}>
          Edit
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon="trash" danger onSelect={noop}>
          Delete
        </MenuItem>
      </Still>
      {/* One row down, so its first item is level with the row that opened it. */}
      <div className="mt-(--c-row-h)">
        <Still label="Open with" className="w-52">
          <MenuItem onSelect={noop} {...forced("focus")}>
            Open external
          </MenuItem>
          <MenuItem onSelect={noop}>Open with credential…</MenuItem>
        </Still>
      </div>
    </Row>
  );
}

const EVENTS = [
  { group: "Entries", names: ["Created entry", "Updated entry", "Deleted entry", "Viewed entry", "Password changed"] },
  { group: "Folders", names: ["Created folder", "Updated folder", "Deleted folder"] },
  { group: "Members", names: ["Added member", "Removed member", "Changed role", "Sent invitation"] },
] as const;

function EventItems({ hidden, onToggle }: { hidden: ReadonlySet<string>; onToggle: (name: string) => void }) {
  return (
    <>
      {EVENTS.map(({ group, names }, i) => (
        <div key={group} role="group" aria-label={group}>
          {i > 0 && <MenuSeparator />}
          <MenuHeader>{group}</MenuHeader>
          {names.map((name) => (
            <MenuItem key={name} keepOpen checked={!hidden.has(name)} onSelect={() => onToggle(name)}>
              {name}
            </MenuItem>
          ))}
        </div>
      ))}
    </>
  );
}

function Long() {
  return (
    <Row className="items-start gap-6">
      <Labeled label="Headings, more than fit">
        <Still label="Event types" menuClassName="max-h-66 overflow-y-auto">
          <EventItems hidden={new Set(["Viewed entry"])} onToggle={noop} />
        </Still>
      </Labeled>
      <Labeled label="Long words are cut off">
        <Still label="Lock">
          <MenuHeader>Acme Infrastructure</MenuHeader>
          <MenuItem icon="lock" end="⌘⇧L" onSelect={noop}>
            Lock Acme Infrastructure, Frankfurt and Toronto
          </MenuItem>
          <MenuItem icon="folderOpen" onSelect={noop}>
            Open vault file...
          </MenuItem>
        </Still>
      </Labeled>
    </Row>
  );
}

function Actions() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button ref={anchor} iconEnd="chevronDown" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Chat actions
      </Button>
      <Popover anchorRef={anchor} open={open} onClose={close} padding={false}>
        <Menu aria-label="Chat actions" onClose={close}>
          <MenuItem icon="pencil" onSelect={noop}>
            Rename
          </MenuItem>
          <MenuItem icon="pin" onSelect={noop}>
            Pin
          </MenuItem>
          <MenuItem icon="archive" onSelect={noop}>
            Archive
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onSelect={noop}>
            Delete
          </MenuItem>
        </Menu>
      </Popover>
    </>
  );
}

function EventTypes() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const toggle = (name: string) => setHidden((prev) => new Set(prev.has(name) ? [...prev].filter((n) => n !== name) : [...prev, name]));
  return (
    <>
      <Button ref={anchor} variant="ghost" iconEnd="chevronDown" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Event types
      </Button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} padding={false}>
        <Menu aria-label="Event types" className="max-h-80 w-60 overflow-y-auto">
          <EventItems hidden={hidden} onToggle={toggle} />
        </Menu>
      </Popover>
    </>
  );
}

function Live() {
  return (
    <Row>
      <Actions />
      <EventTypes />
    </Row>
  );
}

const show: Show = {
  group: "Overlays",
  summary: "The actions for one thing, in a popover.",
  examples: [
    { title: "States", note: "The pointer and the keyboard look the same: one fill, no ring.", on: ["sheet", "canvas"], render: States },
    { title: "With a second line", note: "For a choice that needs a few words to be clear. The line wraps.", render: TwoLines },
    { title: "With a side menu", note: "The row that opened it stays lit.", render: SideMenu },
    { title: "Long", note: "The screen caps the height and lets it scroll.", render: Long },
    { title: "Try it", note: "Arrows, Home, End and the first letter move between the actions.", render: Live },
  ],
};

export default show;
