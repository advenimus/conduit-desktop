import { useState } from "react";
import type { Show } from "../../catalogue/show";
import { Button } from "../Button/Button";
import { InlineNote } from "../InlineNote/InlineNote";
import { Select } from "../Select/Select";
import { Slider } from "../Slider/Slider";
import { Switch } from "../Switch/Switch";
import { Tag } from "../Tag/Tag";
import { TextInput } from "../TextInput/TextInput";
import { SettingsRow } from "./SettingsRow";

const noop = () => {};

function Controls() {
  const [local, setLocal] = useState(true);
  const [blink, setBlink] = useState(false);
  return (
    <div className="w-full max-w-content">
      <SettingsRow title="Local backup" description="Encrypted with your master password and saved to a folder you pick." toggle={<Switch checked={local} onChange={setLocal} />} />
      <SettingsRow title="Cursor blink" toggle={<Switch checked={blink} onChange={setBlink} />} />
      <SettingsRow
        title="Default shell"
        description="For new local terminals."
        htmlFor="show-shell"
        control={
          <Select id="show-shell" width="md" defaultValue="zsh">
            <option value="zsh">Zsh</option>
            <option value="bash">Bash</option>
          </Select>
        }
      />
      <SettingsRow title="Backups" description="Last backup 2 hours ago." control={<Button size="sm">Back up now</Button>} />
      <SettingsRow title="Display name" control={<span className="text-body text-ink-secondary">Alex Morgan</span>} />
      <SettingsRow title="Font size" htmlFor="show-font-size" control={<span className="text-meta text-ink-muted tabular-nums">14px</span>} wide>
        <Slider id="show-font-size" min={8} max={32} defaultValue={14} marks={["8px", "", "32px"]} />
      </SettingsRow>
    </div>
  );
}

function States() {
  return (
    <div className="w-full max-w-content">
      <SettingsRow title="Cloud backup" badge={<Tag tone="info">Pro and Team</Tag>} description="Keeps an encrypted copy off this computer." toggle={<Switch checked={false} onChange={noop} disabled />} />
      <SettingsRow title="Quick Unlock" description="This computer has no fingerprint reader." />
      <SettingsRow
        title="Ignore certificate errors for every web entry in this vault, including the ones shared with you"
        description="Trusts self-signed or expired certificates; use it only for internal services you know, because anyone on the network could otherwise stand in for them."
        toggle={<Switch checked onChange={noop} />}
      />
      <SettingsRow
        title="Vault to open"
        description="Opens acme_infrastructure_frankfurt_and_toronto_production_and_staging_shared_with_the_night_shift_and_the_office_2026 when Conduit starts."
        control={<Button size="sm">Choose...</Button>}
      />
      <SettingsRow
        title="Folder"
        description={<span className="block truncate font-mono">/Users/alex/Library/Application Support/conduit/backups/acme-infrastructure/vault-2026-09-28-daily.conduit</span>}
        control={<Button size="sm">Change...</Button>}
      />
      <SettingsRow
        title="Saved copies"
        description="Conduit keeps each copy encrypted for 30 days, and removes the oldest ones first when the folder grows past the size you chose."
        control={
          <>
            <Button size="sm">Show the folder</Button>
            <Button size="sm">Delete all copies now</Button>
          </>
        }
      />
      <SettingsRow title="Hostname" htmlFor="show-hostname" description="Connects by this name instead of the IP" control={<TextInput id="show-hostname" placeholder="Optional" />}>
        <InlineNote icon="alertTriangle" tone="warning" size="sm">
          Signing in by IP can take 6 seconds. Add a hostname to skip the wait.
        </InlineNote>
      </SettingsRow>
    </div>
  );
}

const show: Show = {
  group: "Lists",
  summary: "One setting: what it is on the left, its control on the right.",
  examples: [
    { title: "With each kind of control", note: "A hairline between rows, none under the last.", on: ["overlay", "sheet"], render: Controls },
    { title: "Badge, disabled, long words and a note", on: "overlay", render: States },
  ],
};

export default show;
