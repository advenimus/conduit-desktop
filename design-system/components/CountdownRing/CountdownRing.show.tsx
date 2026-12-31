import { useEffect, useState } from "react";
import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { Fact, FactList } from "../FactList/FactList";
import { IconButton } from "../IconButton/IconButton";
import { CountdownRing } from "./CountdownRing";

const LABEL = "Time left for this code";
const PERIOD = 30;

const AMOUNTS: Readonly<Record<string, number>> = {
  "A new code": 30,
  "Part of it": 18,
  "Its last 6 seconds": 6,
  "Its last 5 seconds": 5,
  "The last one": 1,
  "Run out": 0,
};

function Amounts() {
  return (
    <Row className="items-start gap-8">
      {Object.entries(AMOUNTS).map(([name, remaining]) => (
        <Labeled key={name} label={name}>
          <Column className="gap-3">
            <CountdownRing label={LABEL} remaining={remaining} period={PERIOD} />
            <CountdownRing label={LABEL} remaining={remaining} period={PERIOD} showSeconds />
          </Column>
        </Labeled>
      ))}
    </Row>
  );
}

function BesideCode() {
  return (
    <FactList layout="above" className="w-72">
      <Fact label="One-time password" mono actions={<IconButton size="sm" icon="copy" label="Copy code" />}>
        <span className="flex items-center gap-2">
          287 082
          <CountdownRing label={LABEL} remaining={12} period={PERIOD} showSeconds />
        </span>
      </Fact>
      <Fact label="Without the seconds" mono actions={<IconButton size="sm" icon="copy" label="Copy code" />}>
        <span className="flex items-center gap-2">
          287 082
          <CountdownRing label={LABEL} remaining={4} period={PERIOD} />
        </span>
      </Fact>
    </FactList>
  );
}

const SHORT_PERIOD = 10;

function Counting() {
  const [remaining, setRemaining] = useState(SHORT_PERIOD);
  useEffect(() => {
    const timer = window.setInterval(() => setRemaining((now) => (now <= 1 ? SHORT_PERIOD : now - 1)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <CountdownRing label={LABEL} remaining={remaining} period={SHORT_PERIOD} showSeconds />;
}

const show: Show = {
  group: "Status",
  summary: "Something short is running out: the seconds left of a one-time code.",
  examples: [
    { title: "Amounts", note: "Red for the last 5 seconds.", on: ["sheet", "overlay"], render: Amounts },
    { title: "Beside a code", on: ["sheet", "overlay"], render: BesideCode },
    { title: "Counting", note: "It moves one step each second, and is full again for the next code.", render: Counting },
  ],
};

export default show;
