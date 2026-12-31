import { Column, forced, Matrix, type Show, type StateProps } from "../../catalogue/show";
import { TextLink } from "./TextLink";

const noop = () => {};

const STATES: Readonly<Record<string, StateProps<{ disabled: boolean }>>> = {
  Rest: {},
  Hover: forced("hover"),
  Focus: forced("focus"),
  Disabled: { disabled: true },
};

const PAGE = "https://github.com";

function States() {
  return (
    <Matrix rows={["In Conduit", "In the browser"]} columns={Object.keys(STATES)}>
      {(row, state) => {
        const { disabled, ...forcedState } = STATES[state];
        if (row === "In Conduit") return <TextLink onClick={noop} disabled={disabled} {...forcedState}>Mobile settings</TextLink>;
        return disabled ? null : <TextLink href={PAGE} {...forcedState}>Release on GitHub</TextLink>;
      }}
    </Matrix>
  );
}

function InSentences() {
  return (
    <Column className="max-w-80">
      <p className="text-body text-ink-muted">
        No account yet? <TextLink onClick={noop}>Create account</TextLink>
      </p>
      <p className="text-body text-ink-secondary">
        Scan the code in <TextLink onClick={noop}>Mobile settings</TextLink> with your phone, or read <TextLink href={PAGE}>how pairing keeps your vaults apart from everything else</TextLink> first.
      </p>
      <p className="text-meta text-ink-muted">
        In small text it is small too. <TextLink onClick={noop}>See plans</TextLink>
      </p>
    </Column>
  );
}

const show: Show = {
  group: "Actions",
  summary: "A few words inside a sentence that lead somewhere, in Conduit or in the browser.",
  examples: [
    { title: "In sentences", note: "Always underlined, so the blue is not the only sign.", on: ["canvas", "sheet", "overlay"], render: InSentences },
    { title: "States", render: States },
  ],
};

export default show;
