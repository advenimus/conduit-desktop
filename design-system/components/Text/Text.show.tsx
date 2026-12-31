import { Column, Labeled, Row, type Show } from "../../catalogue/show";
import { TextInput } from "../TextInput/TextInput";
import { cx } from "../shared/cx";
import { FieldLabel, Hint, InlineCode, SECTION_LABEL_CLASS } from "./Text";

function Words() {
  return (
    <Column className="max-w-96">
      <div>
        <FieldLabel htmlFor="show-backup-folder">Backup folder</FieldLabel>
        <TextInput id="show-backup-folder" defaultValue="~/Documents/Conduit backups" />
        <Hint className="mt-1">Backups older than 30 days are removed.</Hint>
      </div>
      <p className="text-body text-ink-secondary">
        Add <InlineCode>192.0.2.10 windows-server.local</InlineCode> to <InlineCode>/etc/hosts</InlineCode>, then connect again.
      </p>
      <Labeled label="Small code in a message">
        <p className="text-body text-ink-secondary">
          Claude Code is signed out. Run <InlineCode size="meta">claude auth login</InlineCode> in a terminal, then try again.
        </p>
      </Labeled>
      <Labeled label="A section label">
        <h3 className={SECTION_LABEL_CLASS}>Opened by you</h3>
      </Labeled>
    </Column>
  );
}

function Long() {
  return (
    <Row className="items-start gap-8">
      <Labeled label="Code that wraps keeps its round ends" className="w-56">
        <p className="text-body text-ink-secondary">
          Run <InlineCode>sudo systemctl restart nginx php-fpm redis-server</InlineCode> when the change is saved.
        </p>
      </Labeled>
      <Labeled label="A long hint" className="w-56">
        <Hint>Anyone who imports the file needs this passphrase, and it cannot be recovered.</Hint>
      </Labeled>
    </Row>
  );
}

function InARow() {
  return (
    <div className={cx("flex w-80 flex-col gap-1 rounded-lg bg-selected p-3")} data-selected="">
      <p className="text-body text-ink">
        <InlineCode>db-01</InlineCode> on a selected row
      </p>
      <Hint>The hint gets stronger there by itself.</Hint>
    </div>
  );
}

const show: Show = {
  group: "Content",
  summary: "Labels, hints and code inside running text.",
  examples: [
    { title: "Labels, hints and code", on: ["sheet", "canvas", "overlay"], render: Words },
    { title: "Long words", render: Long },
    { title: "On a selected row", render: InARow },
  ],
};

export default show;
