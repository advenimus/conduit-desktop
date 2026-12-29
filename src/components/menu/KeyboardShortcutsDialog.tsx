import { Dialog, Kbd, SectionHeader } from "@conduit/design-system";
import { shortcutsByGroup, shortcutText } from "../../lib/shortcuts";

/** Every keyboard shortcut of the app, in groups, as this computer writes them. */
export default function KeyboardShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open title="Keyboard shortcuts" onClose={onClose} closeOnEscape width={520}>
      <div data-cv-shortcuts="" className="flex flex-col gap-5">
        {shortcutsByGroup().map(({ group, items }) => (
          <section key={group} aria-label={group}>
            <SectionHeader title={group} spacing="sm" />
            <ul className="flex flex-col">
              {items.map((item) => (
                <li key={item.id} className="flex min-h-row items-center justify-between gap-4 text-body text-ink-secondary">
                  <span className="min-w-0">{item.label}</span>
                  <Kbd>{shortcutText(item)}</Kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
