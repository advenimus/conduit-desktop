import type { CSSProperties } from "react";
import { cx } from "../../components/shared/cx";
import { FLOATING, PLATE, SHEET, TRAY } from "../../components/shared/surfaces";
import { DIALOG_PANEL } from "../../components/Dialog/DialogParts";
import { Labeled, Row, type Show } from "../show";

const CORNERS = [
  ["6", "rounded", "Tags, tree chips"],
  ["7", "rounded-chip", "Larger chips"],
  ["8", "rounded-md", "Buttons, rows, fields"],
  ["10", "rounded-lg", "Sheets and cards"],
  ["11", "rounded-tray", "Trays"],
  ["14", "rounded-dialog", "Dialogs"],
] as const;

const HEIGHTS = [
  ["26", "h-control-sm", "Small button"],
  ["30", "h-row", "Tree row"],
  ["32", "h-control", "Button, field"],
  ["36", "h-control-lg", "Large button"],
  ["38", "h-row-lg", "List row"],
  ["44", "h-row-2line", "Row with two lines"],
] as const;

function Corners() {
  return (
    <Row className="gap-6">
      {CORNERS.map(([px, look, use]) => (
        <Labeled key={px} label={use} className="w-32">
          <span className={cx("flex h-16 items-center justify-center border border-line-strong bg-tray text-meta text-ink-secondary tabular-nums", look)}>{px}</span>
          <code className="allow-select font-mono text-meta text-ink-muted">{look}</code>
        </Labeled>
      ))}
    </Row>
  );
}

function Heights() {
  return (
    <Row className="items-end gap-6">
      {HEIGHTS.map(([px, look, use]) => (
        <Labeled key={px} label={use} className="w-32">
          <span className={cx("flex items-center justify-center rounded-md bg-well text-meta text-ink-secondary tabular-nums", look)}>{px}</span>
          <code className="allow-select font-mono text-meta text-ink-muted">{look}</code>
        </Labeled>
      ))}
    </Row>
  );
}

function Layers() {
  return (
    // Room for the dialog's shadow, which reaches 72px down.
    <Row className="items-start gap-8 pb-14">
      <Labeled label="SHEET" className="w-40"><span className={cx("h-20 rounded-lg", SHEET)} /></Labeled>
      <Labeled label="TRAY, with a sheet in it" className="w-40">
        <span className={cx("flex h-20 flex-col", TRAY)}>
          <span className="h-7" />
          <span className={cx("-mx-px -mb-px flex-1 rounded-lg", SHEET)} />
        </span>
      </Labeled>
      <Labeled label="PLATE" className="w-24"><span className={cx("h-control rounded-md", PLATE)} /></Labeled>
      <Labeled label="FLOATING" className="w-40"><span className={cx("h-20", FLOATING)} /></Labeled>
      <Labeled label="DIALOG_PANEL" className="w-40"><span className={cx("h-20", DIALOG_PANEL)} /></Labeled>
    </Row>
  );
}

const ORDER = [0, 1, 2, 3] as const;

function Motion() {
  return (
    <div className="grid w-96 grid-cols-4 gap-3">
      {ORDER.map((order) => (
        <span key={order} className={cx("h-14 animate-arrive rounded-lg", SHEET)} style={{ "--arrive-order": order } as CSSProperties} />
      ))}
    </div>
  );
}

const show: Show = {
  group: "Foundations",
  summary: "Heights, corners and the few layers everything is built from. Shadows are one or two pixels, except under what floats.",
  examples: [
    { title: "Heights", render: Heights },
    { title: "Corners", render: Corners },
    { title: "Layers", note: "components/shared/surfaces.ts holds them, so a part never makes its own.", on: ["sheet", "canvas"], render: Layers },
    { title: "Arriving", note: "Sections of a page come in 35 ms apart, once. Open this page again to see it.", render: Motion },
  ],
};

export default show;
