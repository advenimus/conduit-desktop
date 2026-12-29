import { useRef, useLayoutEffect, type ReactNode } from "react";
import { Labeled, Row, type Show } from "../../catalogue/show";
import { Card } from "../Card/Card";
import { ListRow } from "../ListRow/ListRow";
import { SearchInput } from "../SearchInput/SearchInput";
import { ScrollArea, type ScrollAreaProps } from "./ScrollArea";

const noop = () => {};
const CHATS = ["The shop feels slow today", "Renew the certificate on lb-01", "Check last night's backups", "Weekly patch round", "Night watch", "Move Grafana to web-02", "Who changed the firewall"];
const RUNS = [["Night watch", "Every day at 2:30 AM"], ["Weekly patch round", "Sundays at 4:00 AM"], ["Certificate check", "Every Monday at 9:00 AM"], ["Disk space", "Every hour"]];

function Pane({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-52 flex-col">
      <div className="px-3 pb-2">
        <SearchInput aria-label="Search" placeholder="Search" value="" onChange={noop} />
      </div>
      {children}
    </div>
  );
}

/** Opens a little way down, as after a turn of the wheel. */
function Scrolled(props: ScrollAreaProps) {
  const area = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (area.current) area.current.scrollTop = 14;
  }, []);
  return <ScrollArea ref={area} {...props} />;
}

const rows = (names: readonly string[]) =>
  names.map((name) => (
    <ListRow key={name} leading="message" onClick={noop}>
      {name}
    </ListRow>
  ));

const cards = (
  <div className="space-y-2">
    {RUNS.map(([name, when]) => (
      <Card key={name} inset="rows">
        <ListRow description={when}>{name}</ListRow>
      </Card>
    ))}
  </div>
);

function Rows() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Everything fits" className="w-64">
        <Pane>
          <ScrollArea inset="rows">{rows(CHATS.slice(0, 3))}</ScrollArea>
        </Pane>
      </Labeled>
      <Labeled label="At the top" className="w-64">
        <Pane>
          <ScrollArea inset="rows">{rows(CHATS)}</ScrollArea>
        </Pane>
      </Labeled>
      <Labeled label="Scrolled: the line shows" className="w-64">
        <Pane>
          <Scrolled inset="rows">{rows(CHATS)}</Scrolled>
        </Pane>
      </Labeled>
    </Row>
  );
}

function Cards() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="At the top" className="w-64">
        <Pane>
          <ScrollArea>{cards}</ScrollArea>
        </Pane>
      </Labeled>
      <Labeled label="Scrolled" className="w-64">
        <Pane>
          <Scrolled>{cards}</Scrolled>
        </Pane>
      </Labeled>
    </Row>
  );
}

const show: Show = {
  group: "Lists",
  summary: "What scrolls in a side pane. Rows that went up end at a line.",
  examples: [
    { title: "Rows", note: 'inset="rows". The drawings of the rows stand under the edge of the search field.', on: "canvas", render: Rows },
    { title: "Cards and trays", note: "They keep the edges of the search field, with and without a scroll bar.", on: ["canvas", "sheet"], render: Cards },
  ],
};

export default show;
