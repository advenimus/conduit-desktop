import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { Kbd } from "./Kbd";

const KEYS = ["⌘N", "⌘⇧K", "⌘⌥↓", "⌘,", "⌘\\", "Esc", "F1", "Delete", "Ctrl+P", "Ctrl+Shift+Tab"];

const SHORTCUTS = [
  { words: "New chat", keys: "⌘N" },
  { words: "Quick Connect", keys: "⌘⇧K" },
  { words: "Next tab", keys: "Ctrl+Tab" },
  { words: "Stop the reply (in the message box)", keys: "Esc" },
];

function Keys() {
  return (
    <Row className="gap-2">
      {KEYS.map((keys) => (
        <Kbd key={keys}>{keys}</Kbd>
      ))}
    </Row>
  );
}

function InAList() {
  return (
    <Column className="max-w-sm gap-0">
      {SHORTCUTS.map(({ words, keys }) => (
        <div key={words} className="flex h-row items-center justify-between gap-4 text-body text-ink-secondary">
          <span className="min-w-0 truncate">{words}</span>
          <Kbd>{keys}</Kbd>
        </div>
      ))}
    </Column>
  );
}

function SelectedAndFilled() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="On a selected row">
        <div data-selected="" className="flex h-row w-56 items-center justify-between rounded-md bg-selected px-2.5 text-body">
          <span>New chat</span>
          <Kbd>⌘N</Kbd>
        </div>
      </Labeled>
      <Labeled label="In a filled button">
        <Button variant="primary">
          Quick Connect
          <Kbd onFilled>⌘⇧K</Kbd>
        </Button>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Content",
  summary: "The keys of a shortcut.",
  examples: [
    { title: "One key and several", on: ["sheet", "canvas", "overlay"], render: Keys },
    { title: "In the list of shortcuts", on: "overlay", render: InAList },
    { title: "Selected, and on the key color", render: SelectedAndFilled },
  ],
};

export default show;
