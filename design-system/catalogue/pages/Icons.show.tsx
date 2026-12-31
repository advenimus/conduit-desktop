import { DEFAULT_ICON_PACK, Icon, ICON_PACKS, SEMANTIC_ICON_NAMES, type SemanticIconName } from "../../icons";
import { Matrix, Row, type Show } from "../show";

const PREVIEW: readonly SemanticIconName[] = ["folder", "terminal", "desktop", "globe", "key", "search", "settings", "cloud", "menu", "splitHorizontal", "splitVertical", "ellipsis", "circleFilled"];
/** The default first, as in Settings. */
const PACKS = [...ICON_PACKS].sort((a, b) => Number(b.id === DEFAULT_ICON_PACK) - Number(a.id === DEFAULT_ICON_PACK));
const SIZES = [12, 16, 20, 24] as const;

function Packs() {
  return (
    <Matrix rows={PACKS.map((pack) => pack.id)} columns={["Drawings"]} rowLabel={(id) => PACKS.find((pack) => pack.id === id)?.label ?? id}>
      {(pack) => (
        <span data-catalogue-pack={pack} className="flex gap-3 text-ink-secondary">
          {PREVIEW.map((name) => (
            <Icon key={name} name={name} pack={pack} size={16} className="shrink-0" />
          ))}
        </span>
      )}
    </Matrix>
  );
}

function Sizes() {
  return (
    <Row className="items-end gap-8 text-ink-secondary">
      {SIZES.map((size) => (
        <span key={size} className="flex flex-col items-center gap-2">
          <Icon name="terminal" size={size} compact={size === 12} />
          <span className="text-meta text-ink-muted tabular-nums">{size}</span>
        </span>
      ))}
    </Row>
  );
}

function All() {
  return (
    <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-4 gap-y-3">
      {SEMANTIC_ICON_NAMES.map((name) => (
        <span key={name} data-catalogue-icon={name} className="flex min-w-0 items-center gap-2.5 text-ink">
          <Icon name={name} size={16} className="shrink-0" />
          <span className="allow-select truncate text-meta text-ink-muted">{name}</span>
        </span>
      ))}
    </div>
  );
}

const show: Show = {
  group: "Foundations",
  summary: "Six sets of drawings behind one list of names. A part asks for the meaning, and the chosen set draws it.",
  examples: [
    { title: "Every name in the chosen set", render: All },
    { title: "The six sets", render: Packs },
    { title: "Sizes", note: "16 almost everywhere. 12 only beside small text.", render: Sizes },
  ],
};

export default show;
