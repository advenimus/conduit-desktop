import { useState } from "react";
import { forced, Labeled, Row, type Show } from "../../catalogue/show";
import { SettingsRow } from "../SettingsRow/SettingsRow";
import { Slider } from "./Slider";

function States() {
  return (
    <Row className="items-start gap-x-8 gap-y-4">
      <Labeled label="Rest" className="w-48">
        <Slider aria-label="Rest" defaultValue={40} />
      </Labeled>
      <Labeled label="Hover" className="w-48">
        <Slider aria-label="Hover" defaultValue={40} {...forced("hover")} />
      </Labeled>
      <Labeled label="Focus" className="w-48">
        <Slider aria-label="Focus" defaultValue={40} {...forced("focus")} />
      </Labeled>
      <Labeled label="Disabled" className="w-48">
        <Slider aria-label="Disabled" defaultValue={40} disabled />
      </Labeled>
      <Labeled label="At the lowest" className="w-48">
        <Slider aria-label="Lowest" defaultValue={0} />
      </Labeled>
      <Labeled label="At the highest" className="w-48">
        <Slider aria-label="Highest" defaultValue={100} />
      </Labeled>
    </Row>
  );
}

function InSettings() {
  const [size, setSize] = useState(14);
  // The thumb's place, 0 to 100. As in Settings, 100% sits in the middle and the number goes by fives.
  const [place, setPlace] = useState(50);
  const zoom = Math.round((place <= 50 ? 75 + place / 2 : place + 50) / 5) * 5;
  return (
    <div className="w-full max-w-[560px]">
      <SettingsRow title="Font size" htmlFor="show-font-size" control={<span className="text-meta text-ink-muted tabular-nums">{size}px</span>} wide>
        <Slider id="show-font-size" min={10} max={24} value={size} onChange={(e) => setSize(Number(e.target.value))} />
      </SettingsRow>
      <SettingsRow title="Zoom" htmlFor="show-zoom" control={<span className="text-meta text-ink-muted tabular-nums">{`${zoom}%`}</span>} wide>
        <Slider id="show-zoom" value={place} onChange={(e) => setPlace(Number(e.target.value))} marks={["75%", "100%", "150%"]} />
      </SettingsRow>
    </div>
  );
}

const show: Show = {
  group: "Choices",
  summary: "A value between two ends, when the exact number matters less than the feel.",
  examples: [
    { title: "States", on: ["sheet", "overlay"], render: States },
    { title: "In Settings", note: "The number sits beside the title. Marks name both ends and the middle.", on: "overlay", render: InSettings },
  ],
};

export default show;
