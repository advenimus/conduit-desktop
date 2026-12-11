import { Dialog, Kbd } from "../ui";
import { shortcutsByGroup, shortcutText } from "../../lib/shortcuts";

/** Every keyboard shortcut of the app, in groups, as this computer writes them. */
export default function KeyboardShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      open
      title="Keyboard shortcuts"
      onClose={onClose}
      closeOnEscape
      width={520}
    >
      <div data-cv-shortcuts="" className="flex flex-col gap-4">
        {shortcutsByGroup().map(({ group, items }) => (
          <section key={group} aria-label={group}>
            <h3 className="pb-1 text-meta font-semibold text-ink-muted">{group}</h3>
            <ul className="flex flex-col">
              {items.map((item) => (
                <li key={item.id} className="flex h-row items-center justify-between gap-3 text-body text-ink">
                  <span>{item.label}</span>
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
