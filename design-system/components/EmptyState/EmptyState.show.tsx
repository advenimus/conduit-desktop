import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { cx } from "../shared/cx";
import { SHEET } from "../shared/surfaces";
import { Button } from "../Button/Button";
import { EmptyState } from "./EmptyState";

function Page() {
  return (
    <EmptyState
      className="self-stretch"
      icon="folder"
      title="No entries yet"
      description="Add a server, a login or a document to get started"
      action={
        <Button variant="primary" icon="plus">
          New entry
        </Button>
      }
    />
  );
}

function Smaller() {
  return (
    <Row className="items-start gap-10">
      <Labeled label="No action" className="w-64">
        <EmptyState icon="circleCheck" title="Nothing to review" description="Every device agrees" />
      </Labeled>
      <Labeled label="No drawing" className="w-64">
        <EmptyState title="Not signed in" description="Sign in to use team features." action={<Button>Sign in</Button>} />
      </Labeled>
      <Labeled label="Long words wrap" className="w-64">
        <EmptyState
          icon="search"
          title="No credentials match server-in-the-old-warehouse-building"
          description="Add a credential entry in the vault to pick it here."
        />
      </Labeled>
    </Row>
  );
}

function Lists() {
  return (
    <Column className="max-w-64">
      <EmptyState compact title="No chats yet" action={<Button size="sm">New chat</Button>} />
      <EmptyState compact title="No chats or sessions match" />
      <EmptyState compact title="Scheduled chats run on Pro and Team, so nothing runs on the Free plan" />
    </Column>
  );
}

function InACard() {
  return (
    <div className={cx("w-80 rounded-lg p-3", SHEET)}>
      <EmptyState compact flush title="No vault is trusted on this computer" />
      <EmptyState compact flush title="Agents add what they learn here as they work" />
    </div>
  );
}

const show: Show = {
  group: "Status",
  summary: "What a list or a page says while it holds nothing.",
  examples: [
    { title: "A page", on: ["sheet", "overlay"], render: Page },
    { title: "Parts left out", render: Smaller },
    { title: "A list", note: "One muted line, lined up with the rows.", on: ["sheet", "canvas"], render: Lists },
    { title: "Inside a card", note: "No side inset.", on: "canvas", render: InACard },
  ],
};

export default show;
