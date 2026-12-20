import { useState } from "react";
import {
  Tag,
  Banner,
  Button,
  Callout,
  Card,
  CountBadge,
  EmptyState,
  Kbd,
  SectionHeader,
  Select,
  SettingsRow,
  Slider,
  Spinner,
  Switch,
  ToastCard,
  type TagTone,
  type CalloutTone,
} from "..";
import { Demo, GallerySection } from "./Section";

const TAG_TONES: ReadonlyArray<TagTone> = ["neutral", "info", "success", "warning", "danger"];
const CALLOUT_TONES: ReadonlyArray<CalloutTone> = ["neutral", "info", "warning", "danger", "success"];

function Tags() {
  return (
    <>
      <Demo label="Tag tones (20px, 12px text, subtle fill), CountBadge (neutral, warning), Kbd">
        {TAG_TONES.map((tone) => (
          <Tag key={tone} tone={tone}>
            {tone}
          </Tag>
        ))}
        <Tag tone="warning" icon="wifiOff">
          Offline
        </Tag>
        <CountBadge count={3} />
        <CountBadge count={42} />
        <CountBadge count={250} max={99} />
        <CountBadge tone="warning" count={2} />
        <Kbd>Ctrl+P</Kbd>
        <Kbd>⌘,</Kbd>
        <Button variant="primary" className="gap-2">
          Quick Connect
          <Kbd onFilled>⌘⇧K</Kbd>
        </Button>
      </Demo>
      <Demo label="Spinner 12, 16, 24, with text">
        <Spinner size={12} />
        <Spinner />
        <Spinner size={24} label="Loading" />
        <Spinner text="Looking for copies..." className="text-meta text-ink-muted" />
      </Demo>
    </>
  );
}

function DismissibleCallout() {
  const [shown, setShown] = useState(true);
  if (!shown) {
    return (
      <Button size="sm" onClick={() => setShown(true)}>
        Show the dismissible callout
      </Button>
    );
  }
  return (
    <Callout
      size="sm"
      icon={null}
      title="Try Pro free for 30 days"
      onDismiss={() => setShown(false)}
      actions={
        <Button size="sm" variant="primary">
          Start free trial
        </Button>
      }
    />
  );
}

function Notices() {
  return (
    <>
      <Demo label="Callout tones, sizes and the plain one-line form" className="grid max-w-[720px] grid-cols-2 items-start">
        {CALLOUT_TONES.map((tone) => (
          <Callout key={tone} tone={tone} title={`A ${tone} callout`} actions={tone === "warning" ? <Button size="sm">Review</Button> : undefined}>
            {tone === "danger" ? "That password did not work." : "Callouts explain something about the section they sit in."}
          </Callout>
        ))}
        <Callout tone="info" size="sm">
          A small callout without a title.
        </Callout>
        <Callout tone="warning" icon={null} title="Without an icon">
          The icon is optional.
        </Callout>
        <DismissibleCallout />
        <Callout plain tone="warning" size="sm" actions={<Button variant="link" size="sm">See plans</Button>}>
          Scheduled chats run on Pro and Team.
        </Callout>
        <Callout plain tone="danger" size="sm">
          The last upload was refused.
        </Callout>
      </Demo>
      <Demo label="Banner tones (28px, role=status, small button actions, the primary one filled)" className="block">
        <div className="flex max-w-[880px] flex-col bg-shell">
          <Banner tone="info" actions={[{ label: "Sync settings", onClick: () => {} }]}>
            This vault syncs to your other devices.
          </Banner>
          <Banner tone="warn" actions={[{ label: "Review changes", onClick: () => {}, primary: true }, { label: "Later", onClick: () => {} }]}>
            3 changes from your other devices need review.
          </Banner>
          <Banner tone="lock" actions={[{ label: "Take over", onClick: () => {}, primary: true }]}>
            This vault is open on another device. A long message wraps to a second line instead of being cut off, so no sync message is lost.
          </Banner>
          <Banner tone="warn" icon="wifiOff" status={false} align="center" actions={[{ label: "Reconnect", onClick: () => {} }]}>
            Offline: working with cached features.
          </Banner>
        </div>
      </Demo>
      <Demo label="ToastCard types" className="grid max-w-[920px] grid-cols-2 items-start">
        <ToastCard type="success" title="Vault saved" message="Your changes are on every device." onClose={() => {}} />
        <ToastCard type="error" title="Could not connect" message="The host did not answer." actions={[{ id: "retry", label: "Try again", onClick: () => {}, variant: "primary" }]} onClose={() => {}} />
        <ToastCard type="warning" title="Offline" message="Working with cached features." onClose={() => {}} />
        <ToastCard type="info" title="Downloading update" progress={{ percent: 45, leftLabel: "45%", rightLabel: "12 MB of 27 MB" }} onClose={() => {}} />
      </Demo>
    </>
  );
}

function Containers() {
  const [local, setLocal] = useState(true);
  return (
    <Demo label="Card (raised, hairline, 10px radius, 16px padding), SectionHeader, SettingsRow (toggle, badge, select, button, wide slider), EmptyState (default, compact, compact flush)" className="grid max-w-[880px] grid-cols-2 items-start">
      <Card>
        <SectionHeader title="Multi-device sync" description="Keep this vault on every device you use." />
        <SettingsRow title="Local backup" description="Keep copies of the vault on this device." toggle={<Switch checked={local} onChange={setLocal} data-cv-toggle="local" />} />
        <SettingsRow title="Cloud backup" badge={<Tag tone="info">Pro and Team</Tag>} toggle={<Switch checked={false} onChange={() => {}} />} />
        <SettingsRow
          title="Default shell"
          description="For new local terminals."
          htmlFor="gallery-shell"
          control={
            <Select id="gallery-shell" width="md" defaultValue="zsh">
              <option value="zsh">Zsh</option>
              <option value="bash">Bash</option>
            </Select>
          }
        />
        <SettingsRow title="Backups" description="Last backup 2 hours ago." control={<Button size="sm">Back up now</Button>} />
        <SettingsRow title="Font size" htmlFor="gallery-font-size" control={<span className="text-meta text-ink-muted tabular-nums">14px</span>} wide>
          <Slider id="gallery-font-size" min={8} max={32} defaultValue={14} marks={["8px", "", "32px"]} />
        </SettingsRow>
      </Card>
      <Card className="flex flex-col gap-4">
        <EmptyState icon="folder" title="No entries yet" description="Add a connection to get started." action={<Button variant="primary" icon="plus">New entry</Button>} />
        <EmptyState compact title="No chats yet" action={<Button size="sm">New chat</Button>} />
        <EmptyState compact flush title="No vault is trusted on this computer" />
      </Card>
    </Demo>
  );
}

export function DisplaySection() {
  return (
    <GallerySection id="display" title="Tag, Kbd, Spinner, Callout, Banner, containers, toasts">
      <Tags />
      <Notices />
      <Containers />
    </GallerySection>
  );
}
