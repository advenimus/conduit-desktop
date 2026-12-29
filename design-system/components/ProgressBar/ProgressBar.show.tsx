import { useEffect, useState } from "react";
import { Column, Labeled, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { ProgressBar } from "./ProgressBar";

function Amounts() {
  return (
    <Column className="max-w-80 gap-5">
      <Labeled label="Nothing yet">
        <ProgressBar label="Upload" value={0} />
      </Labeled>
      <Labeled label="Its first bit">
        <ProgressBar label="Upload" value={0.4} />
      </Labeled>
      <Labeled label="Part of it">
        <ProgressBar label="Upload" value={42} />
      </Labeled>
      <Labeled label="All of it">
        <ProgressBar label="Upload" value={100} />
      </Labeled>
      <Labeled label="Nobody knows how much">
        <ProgressBar label="Building the terminal helper" />
      </Labeled>
    </Column>
  );
}

function Strength() {
  return (
    <Column className="max-w-80 gap-5">
      <ProgressBar role="meter" label="Password strength" value={24} valueText="Weak" tone="danger" start="Strength" end="Weak" />
      <ProgressBar role="meter" label="Password strength" value={56} valueText="Fair" tone="warning" start="Strength" end="Fair" />
      <ProgressBar role="meter" label="Password strength" value={100} valueText="Very strong" tone="success" start="Strength" end="Very strong" />
    </Column>
  );
}

function Words() {
  return (
    <Column className="max-w-80 gap-5">
      <ProgressBar label="Upload" value={42} start="File 1 of 3" end="2.4 MB of 12.5 MB, 5.2 MB/s" />
      <ProgressBar label="Trial used" value={5} max={14} valueText="5 of 14 days" end="9 days left" />
      <ProgressBar label="Copy" value={64} start="quarterly-report-with-every-attachment-2026.pdf" end="64%" />
    </Column>
  );
}

const STEP = 7;

function Moving() {
  const [value, setValue] = useState(0);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setValue((now) => Math.min(100, now + STEP)), 200);
    return () => window.clearInterval(timer);
  }, [running]);
  const start = () => {
    setValue(0);
    setRunning(true);
  };
  return (
    <Column className="max-w-80 items-start">
      <ProgressBar label="Upload" value={value} start="backup.conduit" end={`${value}%`} className="w-full" />
      <Button onClick={start}>Upload</Button>
    </Column>
  );
}

const show: Show = {
  group: "Status",
  summary: "How far something is, or how much of something there is.",
  examples: [
    { title: "Amounts", on: ["sheet", "canvas", "overlay"], render: Amounts },
    { title: "With a tone", note: "The word at the end says the same as the color.", on: ["sheet", "overlay"], render: Strength },
    { title: "With words", note: "Long words at the start are cut. The amount never is.", render: Words },
    { title: "Try it", render: Moving },
  ],
};

export default show;
