import { useRef, useState, type ReactNode } from "react";
import { cx } from "../shared/cx";
import { FLOATING } from "../shared/surfaces";
import { Labeled, Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";
import { FormField } from "../FormField/FormField";
import { PasswordInput } from "../PasswordInput/PasswordInput";
import { TextInput } from "../TextInput/TextInput";
import { SECTION_LABEL_CLASS } from "../Text/Text";
import { Popover, type PopoverPlacement } from "./Popover";

const noop = () => {};

/** The panel's look without its behavior, so several fit on one page. */
function StillPanel({ children, className = "w-72" }: { children: ReactNode; className?: string }) {
  return <div className={cx("p-1", FLOATING, className)}>{children}</div>;
}

function Choices() {
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set(["Favorites", "Recently connected"]));
  return (
    <div className="space-y-2 p-2">
      <p className="text-body font-semibold text-ink">Customize</p>
      <p className={SECTION_LABEL_CLASS}>Show on Home</p>
      <div className="flex flex-col gap-2">
        {["Favorites", "Recently connected", "Agent activity"].map((name) => (
          <Checkbox key={name} checked={shown.has(name)} onChange={(on) => setShown((prev) => new Set(on ? [...prev, name] : [...prev].filter((n) => n !== name)))}>
            {name}
          </Checkbox>
        ))}
      </div>
      <div className="border-t border-hairline pt-2">
        <Button variant="link" size="sm">
          Clear connection history...
        </Button>
      </div>
    </div>
  );
}

function SecretForm() {
  return (
    <div className="space-y-2 p-2">
      <FormField label="Label">
        <TextInput placeholder="Local admin" maxLength={80} />
      </FormField>
      <FormField label="Value">
        <PasswordInput value="" onChange={noop} placeholder="Leave empty to generate" />
      </FormField>
      <p className="text-meta text-ink-muted">Stored encrypted. The notes keep only a link to it.</p>
      <div className="flex justify-end gap-2">
        <Button>Generate</Button>
        <Button variant="primary" disabled>
          Add
        </Button>
      </div>
    </div>
  );
}

function Stills() {
  return (
    <Row className="items-start gap-6">
      <Labeled label="A few choices">
        <StillPanel>
          <Choices />
        </StillPanel>
      </Labeled>
      <Labeled label="A short form">
        <StillPanel className="w-80">
          <SecretForm />
        </StillPanel>
      </Labeled>
      <Labeled label="Words only">
        <StillPanel>
          <p className="p-2 text-body text-ink-secondary">This chat can use every open vault. A click outside or Escape closes this.</p>
        </StillPanel>
      </Labeled>
    </Row>
  );
}

function Opener({ placement, label }: { placement: PopoverPlacement; label: string }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button ref={anchor} iconEnd="chevronDown" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
      </Button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} placement={placement} className="w-72">
        <Choices />
      </Popover>
    </>
  );
}

function Live() {
  return (
    <Row>
      <Opener placement="bottom-start" label="Below, from the left" />
      <Opener placement="bottom-end" label="Below, from the right" />
      <Opener placement="top-start" label="Above" />
    </Row>
  );
}

const show: Show = {
  group: "Overlays",
  summary: "A small panel that hangs on the button that opened it.",
  examples: [
    { title: "What it holds", note: "8px inside the panel's own 4px, so words start 12px in.", on: ["sheet", "canvas"], render: Stills },
    { title: "Try it", note: "It pops in from the button. Escape or a press outside closes it.", render: Live },
  ],
};

export default show;
