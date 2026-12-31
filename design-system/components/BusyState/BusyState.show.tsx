import { Column, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { BusyState } from "./BusyState";

function InADialog() {
  return (
    <Column className="max-w-96">
      <BusyState text="Importing entries..." />
    </Column>
  );
}

function WithMore() {
  return (
    <Column className="max-w-96">
      <BusyState
        text="Waiting for approval..."
        description="Open Conduit on your other device and approve this one. The request ends in ten minutes."
        action={<Button>Cancel</Button>}
      />
    </Column>
  );
}

const show: Show = {
  group: "Status",
  summary: "A pane or a dialog while it works and has nothing else to show.",
  examples: [
    { title: "Alone", on: ["sheet", "overlay"], render: InADialog },
    { title: "With a second line and a way out", on: ["sheet", "overlay"], render: WithMore },
  ],
};

export default show;
