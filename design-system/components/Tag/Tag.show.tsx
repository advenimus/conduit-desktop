import { Column, Matrix, Labeled, Row, type Show } from "../../catalogue/show";
import { DesktopIcon, GlobeIcon, TerminalIcon } from "../../icons";
import type { SemanticIconName } from "../../icons";
import { IconButton } from "../IconButton/IconButton";
import { ListRow } from "../ListRow/ListRow";
import { cx } from "../shared/cx";
import { SHEET } from "../shared/surfaces";
import { CountBadge, Tag, type TagTone } from "./Tag";

const TONES: readonly TagTone[] = ["neutral", "info", "success", "warning", "danger"];
const WORDS: Readonly<Record<TagTone, string>> = { neutral: "Windows", info: "Pro and Team", success: "Synced", warning: "Expires soon", danger: "Blocked" };
const DRAWINGS: Readonly<Record<TagTone, SemanticIconName>> = { neutral: "desktop", info: "shieldCheck", success: "circleCheck", warning: "clock", danger: "lock" };
const COUNTS: Readonly<Record<string, number>> = { "1": 1, "12": 12, "Over 99": 250 };

function Tags() {
  return (
    <Column>
      <Labeled label="Words">
        <Row>
          {TONES.map((tone) => (
            <Tag key={tone} tone={tone}>
              {WORDS[tone]}
            </Tag>
          ))}
        </Row>
      </Labeled>
      <Labeled label="With a drawing">
        <Row>
          {TONES.map((tone) => (
            <Tag key={tone} tone={tone} icon={DRAWINGS[tone]}>
              {WORDS[tone]}
            </Tag>
          ))}
        </Row>
      </Labeled>
    </Column>
  );
}

function Counts() {
  return (
    <Matrix rows={["neutral", "warning"]} columns={Object.keys(COUNTS)}>
      {(tone, column) => <CountBadge tone={tone} count={COUNTS[column]} max={99} />}
    </Matrix>
  );
}

function Long() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Words that wrap stay inside" className="w-40">
        <Tag className="max-w-40">Changes not yet synced to your other computers</Tag>
      </Labeled>
      <Labeled label="No width of its own" className="w-40">
        <Row className="flex-wrap">
          <Tag>acme-infrastructure-production-europe</Tag>
        </Row>
      </Labeled>
      <Labeled label="One long word">
        <Tag className="max-w-40">acme-infrastructure-production</Tag>
      </Labeled>
    </Row>
  );
}

function InRows() {
  return (
    <div className={cx("flex w-96 flex-col gap-px rounded-lg p-1", SHEET)}>
      <ListRow size="lg" leading={<DesktopIcon size={16} className="text-entry-rdp" />} meta={<Tag>Windows</Tag>} onClick={() => {}}>DC-01</ListRow>
      <ListRow size="lg" leading={<GlobeIcon size={16} className="text-entry-web" />} meta={<Tag tone="warning" icon="wifiOff">Offline</Tag>} onClick={() => {}} selected>Grafana</ListRow>
      <ListRow size="lg" leading={<TerminalIcon size={16} className="text-entry-ssh" />} meta={<CountBadge tone="warning" count={2} />} onClick={() => {}} selected>db-01</ListRow>
    </div>
  );
}

// Placed from the badge's left edge, so a wider count grows away from the drawing.
function OnADrawing() {
  return (
    <Row className="gap-8">
      {[3, 12].map((count) => (
        <span key={count} className="relative inline-flex">
          <IconButton icon="sidebarShow" label="Show chats" />
          <CountBadge tone="warning" count={count} max={9} className="pointer-events-none absolute -top-1 left-4.5" />
        </span>
      ))}
    </Row>
  );
}

const show: Show = {
  group: "Status",
  summary: "A short word about a thing, and the count of things that wait.",
  examples: [
    { title: "Tones", on: ["sheet", "canvas", "overlay"], render: Tags },
    { title: "Counts", note: "Amber only for what waits on the person.", on: ["sheet", "canvas"], render: Counts },
    { title: "Long words", render: Long },
    { title: "In rows", note: "The last two rows are selected.", on: "canvas", render: InRows },
    { title: "A count on a drawing", on: ["sheet", "canvas"], render: OnADrawing },
  ],
};

export default show;
