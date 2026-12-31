import { cx } from "../../components/shared/cx";
import type { Show } from "../show";

const SIZES = [
  ["28", "text-display font-semibold", "Welcome to Conduit", "First run and sign-in"],
  ["24", "text-page font-semibold", "Acme Infrastructure", "The title of a page"],
  ["22", "text-title font-semibold", "web-01", "The title of an entry"],
  ["15", "text-dialog font-semibold", "Delete web-01?", "The title of a dialog"],
  ["14", "text-heading font-semibold", "Recently connected", "Headings"],
  ["13", "text-body", "You can bring it back from Recently deleted.", "Everything else"],
  ["12", "text-meta", "19 entries and 4 folders", "Small text. Nothing is smaller"],
] as const;

function Sizes() {
  return (
    <div className="grid w-full grid-cols-[2rem_9rem_1fr_auto] items-baseline gap-x-4 gap-y-4">
      {SIZES.map(([px, look, words, use]) => (
        <div key={px} className="contents">
          <span className="text-meta text-ink-muted tabular-nums">{px}</span>
          <code className="allow-select font-mono text-meta text-ink-muted">{look.split(" ")[0]}</code>
          <span className={cx("truncate text-ink", look)}>{words}</span>
          <span className="text-meta text-ink-muted">{use}</span>
        </div>
      ))}
    </div>
  );
}

function Weights() {
  return (
    <div className="grid grid-cols-[11rem_1fr] items-baseline gap-y-2 text-body text-ink">
      <span className="text-meta text-ink-muted">400, text</span>
      <span>This chat is in Ask for changes, so changes need your OK.</span>
      <span className="text-meta text-ink-muted">500, names and buttons</span>
      <span className="font-medium">This chat is in Ask for changes, so changes need your OK.</span>
      <span className="text-meta text-ink-muted">600, titles</span>
      <span className="font-semibold">This chat is in Ask for changes, so changes need your OK.</span>
    </div>
  );
}

function Numbers() {
  return (
    <div className="grid grid-cols-[8rem_8rem] gap-x-10 text-body text-ink">
      <span className="mb-1 text-meta text-ink-muted">tabular-nums</span>
      <span className="mb-1 text-meta text-ink-muted">Without it</span>
      {["10.0.10.11", "10.0.20.48", "192.168.1.1"].map((address) => (
        <div key={address} className="contents">
          <span className="tabular-nums">{address}</span>
          <span>{address}</span>
        </div>
      ))}
    </div>
  );
}

function Code() {
  return (
    <pre className="allow-select font-mono text-body text-ink">
      {"deploy@web-01:~$ systemctl status nginx --no-pager | head -4\n● nginx.service - A high performance web server\n0O 1lI {}[]() != -> => 'quoted' \"twice\""}
    </pre>
  );
}

const show: Show = {
  group: "Foundations",
  summary: "Inter for the app, JetBrains Mono for code. Seven sizes and three weights.",
  examples: [
    { title: "Sizes", render: Sizes },
    { title: "Weights", render: Weights },
    { title: "Numbers", note: "Addresses, times and counts line up under each other.", render: Numbers },
    { title: "Code", note: "Shown exactly as typed: no two signs join into one.", on: "well", render: Code },
  ],
};

export default show;
