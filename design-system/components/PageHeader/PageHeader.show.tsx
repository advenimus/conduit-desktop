import { Column, Labeled, type Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { EntryChip } from "../EntryChip/EntryChip";
import { IconButton } from "../IconButton/IconButton";
import { PageHeader } from "./PageHeader";

function Pages() {
  return (
    <Column className="gap-8">
      <PageHeader title="Acme Infrastructure" meta="19 entries and 4 folders" actions={<Button icon="settings">Customize</Button>} />
      <PageHeader
        title="Agent activity"
        meta="Kept encrypted on this computer for 90 days, never synced"
        actions={
          <>
            <Button size="sm">Export CSV</Button>
            <Button size="sm">Export JSON</Button>
          </>
        }
      />
      <PageHeader title="Appearance" />
    </Column>
  );
}

function EntryActions() {
  return (
    <>
      <div className="flex items-center gap-0.5">
        <IconButton icon="star" label="Add to favorites" />
        <IconButton icon="pencil" label="Edit entry" />
        <IconButton icon="externalLink" label="Open in external app" />
      </div>
      <Button variant="primary">Open session</Button>
    </>
  );
}

function IconAtTheEnd() {
  return (
    <Column className="gap-6">
      <PageHeader
        kind="entry"
        leading={<EntryChip icon="folder" size="lg" />}
        title="Production"
        meta="12 entries"
        actions={
          <>
            <Button icon="playerPlay">Open all</Button>
            <IconButton icon="plus" label="New entry" />
          </>
        }
      />
      <PageHeader
        kind="entry"
        leading={<EntryChip type="credential" size="lg" />}
        title="Domain Admin"
        meta="Login"
        actions={
          <div className="flex items-center gap-0.5">
            <IconButton icon="star" label="Add to favorites" />
            <IconButton icon="pencil" label="Edit entry" />
          </div>
        }
      />
      <div className="border-t border-hairline" />
    </Column>
  );
}

const LONG_NAME = "web-01 production shop front, behind the load balancer";

function Entry() {
  return (
    <Column className="gap-8">
      <PageHeader kind="entry" leading={<EntryChip type="ssh" size="lg" />} title="web-01" meta="SSH" actions={<EntryActions />} />
      <PageHeader kind="entry" leading={<EntryChip type="rdp" size="lg" live title="Connected" />} title="DC-01" meta="RDP, connected" actions={<EntryActions />} />
      <PageHeader
        kind="entry"
        leading={<EntryChip icon="folder" size="lg" />}
        title="Production"
        meta="12 entries"
        actions={<Button icon="playerPlay">Open all</Button>}
      />
      <Labeled label="A name alone">
        <PageHeader kind="entry" leading={<EntryChip type="document" size="lg" />} title="Runbook" actions={<EntryActions />} />
      </Labeled>
      <Labeled label="A long name" className="w-128">
        <PageHeader kind="entry" leading={<EntryChip type="ssh" size="lg" />} title={<span title={LONG_NAME}>{LONG_NAME}</span>} meta="SSH" actions={<EntryActions />} />
      </Labeled>
    </Column>
  );
}

function Narrow() {
  return (
    <Column className="gap-8">
      <Labeled label="419px" className="w-[419px]">
        <PageHeader kind="entry" leading={<EntryChip type="ssh" size="lg" />} title={<span title={LONG_NAME}>{LONG_NAME}</span>} meta="SSH" actions={<EntryActions />} />
      </Labeled>
      <Labeled label="320px" className="w-80">
        <PageHeader
          title="Acme Infrastructure, production and staging"
          meta="19 entries and 4 folders, shared with everyone on the team"
          actions={<Button icon="plus">New entry</Button>}
        />
      </Labeled>
      <Labeled label="Actions that do not fit on one line" className="w-60">
        <PageHeader
          title="Agent activity"
          meta="Kept for 90 days"
          actions={
            <>
              <Button size="sm">Export CSV</Button>
              <Button size="sm">Export JSON</Button>
              <Button size="sm">Clear all</Button>
            </>
          }
        />
      </Labeled>
    </Column>
  );
}

const show: Show = {
  group: "Content",
  summary: "The title of a page, a line about it, and its actions.",
  examples: [
    { title: "A page", note: "The actions are centered on the title.", on: ["sheet", "overlay"], render: Pages },
    { title: "An entry's page", note: "A slightly smaller title, with the large chip across both lines.", render: Entry },
    { title: "An icon button at the end", note: "Its drawing ends on the page's edge, where the line under it does.", render: IconAtTheEnd },
    { title: "A narrow page", note: "Under 420px of its own width the actions go under the title.", render: Narrow },
  ],
};

export default show;
