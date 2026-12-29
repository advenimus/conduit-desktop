import { EntryChip, type EntryChipType } from "../..";
import { cx } from "../../components/shared/cx";
import { Row, type Show } from "../show";

interface Sample {
  name: string;
  /** The utility a part writes. */
  utility: string;
  use: string;
}

function Swatches({ samples }: { samples: readonly (Sample & { fill: string })[] }) {
  return (
    <div className="grid w-full grid-cols-3 gap-x-6 gap-y-4">
      {samples.map(({ name, utility, use, fill }) => (
        <div key={name} className="flex min-w-0 items-center gap-3">
          <span className={cx("size-11 shrink-0 rounded-md border border-line", fill)} />
          <Words name={name} utility={utility} use={use} />
        </div>
      ))}
    </div>
  );
}

function Words({ name, utility, use }: Sample) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate text-body">
        <span className="font-medium text-ink">{name}</span> <code className="allow-select ml-1 font-mono text-meta text-ink-muted">{utility}</code>
      </span>
      <span className="truncate text-meta text-ink-muted">{use}</span>
    </span>
  );
}

function Lines({ samples }: { samples: readonly (Sample & { line: string })[] }) {
  return (
    <div className="grid w-full grid-cols-2 gap-x-6 gap-y-4">
      {samples.map(({ name, utility, use, line }) => (
        <div key={name} className="flex min-w-0 items-center gap-3">
          <span className={cx("h-11 w-16 shrink-0 rounded-md border bg-sheet", line)} />
          <Words name={name} utility={utility} use={use} />
        </div>
      ))}
    </div>
  );
}

function Inks() {
  const inks = [
    ["text-ink", "Ink", "Names, titles and the words that matter"],
    ["text-ink-secondary", "Ink, second", "Supporting text, a paragraph in a dialog"],
    ["text-ink-muted tabular-nums", "Ink, quiet", "10.0.10.11, 17m ago, 19 entries"],
    ["text-link", "Link", "See plans"],
    ["text-success", "Good", "Connected"],
    ["text-warning", "Waiting", "Needs you"],
    ["text-danger", "Bad", "The host did not answer"],
  ] as const;
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-y-2 text-body">
      {inks.map(([color, name, words]) => (
        <div key={name} className="contents">
          <span className="text-meta leading-5 text-ink-muted">{name}</span>
          <span className={color}>{words}</span>
        </div>
      ))}
    </div>
  );
}

const ENTRY_TYPES: readonly [EntryChipType, string][] = [
  ["ssh", "SSH"],
  ["rdp", "RDP"],
  ["vnc", "VNC"],
  ["web", "Web"],
  ["credential", "Login"],
  ["sshkey", "SSH key"],
  ["document", "Document"],
  ["command", "Command"],
];

function Entries() {
  return (
    <Row className="gap-6">
      {ENTRY_TYPES.map(([type, name]) => (
        <span key={type} className="flex items-center gap-2 text-body text-ink-secondary">
          <EntryChip type={type} />
          {name}
        </span>
      ))}
    </Row>
  );
}

const show: Show = {
  group: "Foundations",
  summary: "Small steps of gray, thin lines, and one strong blue. A scheme changes the blue and nothing else.",
  examples: [
    {
      title: "Surfaces",
      note: "From the window behind everything to what floats above it.",
      render: () => (
        <Swatches
          samples={[
            { name: "Canvas", utility: "bg-canvas", use: "Side panes, the tab strip", fill: "bg-canvas" },
            { name: "Tray", utility: "bg-tray", use: "The lower layer of a tray card", fill: "bg-tray" },
            { name: "Sheet", utility: "bg-sheet", use: "Pages, the upper layer of a card", fill: "bg-sheet" },
            { name: "Overlay", utility: "bg-overlay", use: "Menus, dialogs, messages", fill: "bg-overlay" },
            { name: "Well", utility: "bg-well", use: "Code, the track under tabs", fill: "bg-well" },
            { name: "Selected", utility: "bg-selected", use: "Selected rows", fill: "bg-selected" },
          ]}
        />
      ),
    },
    {
      title: "Lines",
      render: () => (
        <Lines
          samples={[
            { name: "Hairline", utility: "border-hairline", use: "Between panes, around trays", line: "border-hairline" },
            { name: "Line", utility: "border-line", use: "Between things on any surface", line: "border-line" },
            { name: "Line around a box", utility: "border-sheet-line", use: "Around sheets, plain buttons, chips", line: "border-sheet-line" },
            { name: "Line, stronger", utility: "border-line-strong", use: "A card's line under the pointer", line: "border-line-strong" },
            { name: "Edge", utility: "border-edge", use: "Around text boxes and checkboxes", line: "border-edge" },
          ]}
        />
      ),
    },
    { title: "Words", note: "Every one of them reads at 4.5 to 1 or better on each surface.", on: ["canvas", "sheet", "overlay"], render: Inks },
    {
      title: "The key color",
      note: "Try another scheme at the top: these change, the grays stay.",
      render: () => (
        <Swatches
          samples={[
            { name: "Key", utility: "bg-btn-primary", use: "The one main action", fill: "bg-btn-primary bg-btn-shade border-btn-primary-edge" },
            { name: "Focus", utility: "focus-ring", use: "Where the keyboard is", fill: "bg-focus" },
            { name: "Progress", utility: "bg-progress", use: "The moving part of a bar", fill: "bg-progress" },
          ]}
        />
      ),
    },
    {
      title: "States",
      note: "Color never works alone: a state also has a shape, a word or a tooltip.",
      render: () => (
        <Swatches
          samples={[
            { name: "Live", utility: "bg-live", use: "The dot of an open session", fill: "bg-live" },
            { name: "Connecting", utility: "text-connecting", use: "The dot while connecting", fill: "bg-connecting" },
            { name: "Waiting", utility: "bg-waiting", use: "The tray of an approval", fill: "bg-waiting border-waiting-line" },
            { name: "Good", utility: "bg-success-bg", use: "The fill of a good notice", fill: "bg-success-bg border-success-border" },
            { name: "Bad", utility: "bg-danger-bg", use: "The fill of an error", fill: "bg-danger-bg border-danger-border" },
            { name: "Bad, the button", utility: "bg-btn-danger", use: "The button that deletes", fill: "bg-btn-danger bg-btn-shade border-btn-danger-edge" },
          ]}
        />
      ),
    },
    { title: "Entry types", note: "Only the small drawing has the color, never a fill and never words.", on: ["sheet", "canvas"], render: Entries },
  ],
};

export default show;
