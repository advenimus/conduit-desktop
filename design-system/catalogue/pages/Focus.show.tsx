import type { ReactElement, ReactNode } from "react";
import {
  Button,
  Card,
  Checkbox,
  ChoiceCard,
  ChoiceGroup,
  IconButton,
  ListRow,
  Menu,
  MenuItem,
  NavList,
  PasswordInput,
  Radio,
  RadioGroup,
  SearchInput,
  SegmentedControl,
  Select,
  Slider,
  Switch,
  Tabs,
  Textarea,
  TextInput,
  TreeRow,
} from "../..";
import { CircleFilledIcon, GlobeIcon, TerminalIcon } from "../../icons";
import { Force, forced, type Show } from "../show";

const noop = () => {};
const FOCUS = forced("focus");

/** Everything that takes focus and is small enough for a tab strip, which cuts off what sticks out. */
function compactControls(): readonly ReactElement[] {
  return [
    <Button key="sm" size="sm" {...FOCUS}>Small</Button>,
    <Button key="primary" size="sm" variant="primary" {...FOCUS}>Primary</Button>,
    <Button key="ghost" size="sm" variant="ghost" {...FOCUS}>Ghost</Button>,
    <Button key="link" variant="link" {...FOCUS}>Link</Button>,
    <IconButton key="ib-sm" size="sm" icon="close" label="Small icon button" {...FOCUS} />,
    <IconButton key="ib-md" icon="splitHorizontal" label="Icon button" {...FOCUS} />,
    <Checkbox key="check" checked onChange={noop} {...FOCUS}>Checkbox</Checkbox>,
    <RadioGroup key="radio" aria-label="Radio" value="a" onChange={noop}>
      <Radio value="a" {...FOCUS}>Radio</Radio>
    </RadioGroup>,
    <Switch key="switch" checked onChange={noop} label="Switch" {...FOCUS} />,
    <Force key="segments" states={["focus"]} on="[role=radio]">
      <SegmentedControl aria-label="Segments" value="a" onChange={noop} options={[{ value: "a", label: "One" }, { value: "b", label: "Two" }]} />
    </Force>,
    <div key="text" className="w-32"><TextInput aria-label="Text" defaultValue="Text" {...FOCUS} /></div>,
    <div key="password" className="w-32"><PasswordInput aria-label="Password" value="secret" onChange={noop} {...FOCUS} /></div>,
    <div key="search" className="w-36"><SearchInput aria-label="Search" value="web" onChange={noop} {...FOCUS} /></div>,
    <div key="select" className="w-28">
      <Select aria-label="Select" {...FOCUS}>
        <option>Select</option>
      </Select>
    </div>,
    <div key="slider" className="w-24"><Slider aria-label="Slider" defaultValue={40} {...FOCUS} /></div>,
    <div key="listrow" className="w-32"><ListRow onClick={noop} leading="globe" {...FOCUS}>List row</ListRow></div>,
    <div key="treerow" className="w-32" role="tree" aria-label="Tree"><TreeRow depth={0} leading="folder" {...FOCUS}>Tree row</TreeRow></div>,
    <div key="menuitem" className="-mx-1 w-40">
      <Menu aria-label="Menu" autoFocus={false}>
        <MenuItem onSelect={noop} icon="pencil" {...FOCUS}>Menu item</MenuItem>
      </Menu>
    </div>,
    <Force key="nav" states={["focus"]} on="button">
      <NavList aria-label="Pages" value="n" onChange={noop} items={[{ id: "n", label: "Page", icon: "settings" }]} className="w-28" />
    </Force>,
  ];
}

/** The app's own tab, drawn here because the strip around it cuts off what sticks out. */
function PaneTab({ title, icon, active = false, focused = false }: { title: string; icon: ReactNode; active?: boolean; focused?: boolean }) {
  return (
    <div className="cv-tab" data-active={active ? "" : undefined} tabIndex={active ? 0 : -1} {...(focused ? FOCUS : {})}>
      <span className="cv-tab-fill" />
      {icon}
      <span className="cv-tab-label">{title}</span>
      <span title="Connected" className="flex text-live">
        <CircleFilledIcon size={12} />
      </span>
      <IconButton size="sm" tone="inherit" className="cv-tab-close" icon="close" label={`Close ${title}`} tabIndex={-1} {...(active ? FOCUS : {})} />
    </div>
  );
}

/** Tabs lie on the app's gray track. Other controls lie on the bar itself. */
function Strip({ children, track = false }: { children: ReactNode; track?: boolean }) {
  const row = <div className="cv-tabs">{children}</div>;
  return (
    <div className="cv-tabstrip">
      <div className="cv-tabs-room">{track ? <div className="cv-tabs-track">{row}</div> : row}</div>
      <div className="cv-tabstrip-slot">
        <IconButton icon="plus" label="New local shell" className="mx-1" {...FOCUS} />
      </div>
    </div>
  );
}

const STRIPS = 3;

function InStrips() {
  const controls = compactControls();
  const perStrip = Math.ceil(controls.length / STRIPS);
  return (
    <div className="-m-5 self-stretch flex flex-col">
      <Strip track>
        <PaneTab title="web-01" icon={<TerminalIcon size={16} className="text-entry-ssh" />} active />
        <PaneTab title="Focus" icon={<GlobeIcon size={16} className="text-entry-web" />} focused />
        <PaneTab title="docs.example.com" icon={<GlobeIcon size={16} className="text-entry-web" />} />
      </Strip>
      {Array.from({ length: STRIPS }, (_, strip) => (
        <Strip key={strip}>
          {controls.slice(strip * perStrip, (strip + 1) * perStrip).map((control) => (
            <div key={control.key} className="flex shrink-0 items-center self-stretch px-1.5">
              {control}
            </div>
          ))}
        </Strip>
      ))}
    </div>
  );
}

function InACard() {
  return (
    <Card className="flex flex-wrap items-center gap-3">
      {compactControls()}
      <Button {...FOCUS}>Button</Button>
      <Button variant="primary" {...FOCUS}>Primary</Button>
      <Button variant="danger" size="lg" {...FOCUS}>Delete</Button>
      <div className="w-60"><Textarea aria-label="Textarea" defaultValue="Textarea" {...FOCUS} /></div>
      <Force states={["focus"]} on="[role=tab]">
        <Tabs aria-label="Panel tabs" value="a" onChange={noop} items={[{ value: "a", label: "Panel tab" }, { value: "b", label: "Other" }]} />
      </Force>
      <Force states={["focus"]} on="[role=tab]">
        <Tabs aria-label="Underline tabs" variant="underline" value="a" onChange={noop} items={[{ value: "a", label: "Underline tab" }, { value: "b", label: "Other" }]} />
      </Force>
      <ChoiceGroup aria-label="Choice" value="a" onChange={noop} columns={2} className="w-72">
        <ChoiceCard value="a" label="Choice card" description="Focus" {...FOCUS} />
        <ChoiceCard value="b" label="Other card" />
      </ChoiceGroup>
    </Card>
  );
}

function AtAnEdge() {
  return (
    <div className="w-80 overflow-hidden rounded-lg border border-line bg-sheet">
      <ListRow onClick={noop} leading="folder" {...FOCUS}>First row, with focus</ListRow>
      <ListRow onClick={noop} leading="folder">Second row</ListRow>
    </div>
  );
}

const show: Show = {
  group: "Foundations",
  summary: "Where the keyboard is. A 2px ring, inside the edge or 1px outside it, and a fill in menus.",
  examples: [
    { title: "Everything that takes focus", render: InACard },
    { title: "In strips that cut off what sticks out", on: "canvas", render: InStrips },
    { title: "Right at the edge of a box", render: AtAnEdge },
  ],
};

export default show;
