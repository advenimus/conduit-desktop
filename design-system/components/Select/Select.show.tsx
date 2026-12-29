import { Labeled, Row, forced, type Show } from "../../catalogue/show";
import { Select } from "./Select";

const vaults = (
  <>
    <option>Acme Infrastructure</option>
    <option>Personal</option>
  </>
);

function States() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 gap-5">
      <Labeled label="Rest">
        <Select aria-label="Rest">{vaults}</Select>
      </Labeled>
      <Labeled label="Focus">
        <Select aria-label="Focus" {...forced("focus")}>
          {vaults}
        </Select>
      </Labeled>
      <Labeled label="Invalid">
        <Select aria-label="Invalid" aria-invalid>
          <option>Missing gateway</option>
        </Select>
      </Labeled>
      <Labeled label="Invalid, while it is being fixed">
        <Select aria-label="Invalid with focus" aria-invalid {...forced("focus")}>
          <option>Missing gateway</option>
        </Select>
      </Labeled>
      <Labeled label="Disabled">
        <Select aria-label="Disabled" disabled>
          {vaults}
        </Select>
      </Labeled>
      <Labeled label="Long words">
        <Select aria-label="Long words">
          <option>Office gateway for the whole accounting team (gateway.accounting.acme.example)</option>
        </Select>
      </Labeled>
    </div>
  );
}

function Widths() {
  return (
    <div className="flex w-full max-w-content flex-col gap-3">
      <Row>
        {(["sm", "md", "lg"] as const).map((width) => (
          <Select key={width} aria-label={`Width ${width}`} width={width}>
            <option>{width === "sm" ? "Ask first" : width === "md" ? "After 15 minutes" : "Best quality, 32 bit"}</option>
          </Select>
        ))}
      </Row>
      <Select aria-label="Full width">
        <option>Fills its container</option>
      </Select>
    </div>
  );
}

function Filters() {
  return (
    <div className="flex w-full max-w-[32rem] gap-2">
      {["All vaults", "All agents", "All providers", "All kinds"].map((label) => (
        <Select key={label} aria-label={label} width="filter">
          <option>{label}</option>
        </Select>
      ))}
    </div>
  );
}

function Sits() {
  return (
    <Row>
      <Select aria-label="Vault" width="md">
        {vaults}
      </Select>
    </Row>
  );
}

const show: Show = {
  group: "Fields",
  summary: "One answer from a short list. The list itself is the system's own.",
  examples: [
    { title: "States", on: ["sheet", "overlay"], render: States },
    { title: "Widths", note: "sm, md and lg are fixed. Full fills its container.", render: Widths },
    { title: "A row of filters", note: "width filter: they share the room when the row is short.", render: Filters },
    { title: "Where it sits", on: ["canvas", "sheet", "well"], render: Sits },
  ],
};

export default show;
