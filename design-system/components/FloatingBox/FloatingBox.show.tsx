import { Labeled, Row, type Show } from "../../catalogue/show";
import { IconButton } from "../IconButton/IconButton";
import { Menu, MenuItem } from "../Menu/Menu";
import { FloatingBox } from "./FloatingBox";

const noop = () => {};

function SideMenu() {
  return (
    <Labeled label="A menu beside a menu">
      <Row className="items-start gap-1">
        <FloatingBox>
          <Menu aria-label="Model" autoFocus={false} className="w-52">
            <MenuItem onSelect={noop}>Opus</MenuItem>
            <MenuItem onSelect={noop}>Effort</MenuItem>
          </Menu>
        </FloatingBox>
        <FloatingBox>
          <Menu aria-label="Effort" autoFocus={false} className="w-40">
            <MenuItem role="menuitemradio" checked onSelect={noop}>Medium</MenuItem>
            <MenuItem role="menuitemradio" checked={false} onSelect={noop}>High</MenuItem>
          </Menu>
        </FloatingBox>
      </Row>
    </Labeled>
  );
}

function OverAPage() {
  return (
    <Labeled label="A button over a text that scrolls" className="w-80">
      <div className="relative">
        <p className="text-body text-ink-secondary">
          The shop answers in 2.4 seconds. Half of that is the database on db-01, which reads the same table for every product. An index on the category would take most of it away.
        </p>
        <FloatingBox className="absolute inset-x-0 -bottom-2 mx-auto w-fit">
          <IconButton icon="chevronDown" label="Jump to latest" />
        </FloatingBox>
      </div>
    </Labeled>
  );
}

const show: Show = {
  group: "Overlays",
  summary: "The box of a menu or a message, for what a screen puts in place itself.",
  examples: [
    { title: "A side menu", on: ["sheet", "canvas"], render: SideMenu },
    { title: "One button", on: "sheet", render: OverAPage },
  ],
};

export default show;
