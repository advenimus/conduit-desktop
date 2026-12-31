import { useState } from "react";
import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { ListRow } from "../ListRow/ListRow";
import { RevealText } from "./RevealText";

const BEFORE = "The shop feels slow today. What's going on?";
const AFTER = "Slow order search on db-01";

function TryIt() {
  const [named, setNamed] = useState(false);
  return (
    <Column className="items-start gap-5">
      <Button size="sm" onClick={() => setNamed((n) => !n)}>
        {named ? "Start over" : "Name the chat"}
      </Button>
      <Row className="items-start gap-8">
        <Labeled label="As a chat's heading" className="w-56">
          <span className="flex min-w-0 text-heading font-semibold text-ink">
            <RevealText className="truncate" text={named ? AFTER : BEFORE} reveal={named} />
          </span>
        </Labeled>
        <Labeled label="In the chat list" className="w-56">
          <ListRow leading="message" meta="7:24 PM" onClick={() => {}}>
            <RevealText text={named ? AFTER : BEFORE} reveal={named} />
          </ListRow>
        </Labeled>
      </Row>
    </Column>
  );
}

const show: Show = {
  group: "Content",
  summary: "A chat's title that Conduit just wrote: the old words fade, the new ones come in.",
  examples: [
    { title: "Try it", note: "Press the button. A long title ends in dots.", on: ["sheet", "canvas"], render: TryIt },
  ],
};

export default show;
