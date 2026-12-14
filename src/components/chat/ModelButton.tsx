import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { IconSlot, Popover, cx } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import type { ChatProvider } from "../../lib/chatEvents";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";

/**
 * The model button: the provider's logo, its name, the model and any effort that is not the default; it
 * opens `menu`. A pick closes the menu and sends focus to `onClosed` (the message box); Escape leaves it
 * on the button.
 */
export default function ModelButton({ provider, parts, label, title, className, onClosed, menu, ...data }: {
  provider: ChatProvider;
  parts: { provider: string; model: string; effort: string | null };
  label: string;
  title?: string;
  className?: string;
  onClosed?: () => void;
  menu: (close: () => void) => ReactNode;
} & Record<`data-${string}`, string>) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // A menu opened again while the last one still plays its close starts afresh, focus included.
  const [opened, setOpened] = useState(0);
  const wasOpen = useRef(false);
  const picked = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      picked.current = false;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    // The Popover hands focus back to this button; a pick goes on to the message box.
    const active = document.activeElement;
    if (picked.current && onClosed && (active === anchor.current || active === document.body)) onClosed();
  }, [open, onClosed]);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={label}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) setOpened((n) => n + 1);
          setOpen(!open);
        }}
        className={cx(
          "flex h-6 min-w-0 shrink items-center gap-1.5 rounded-full border border-card-border px-2 text-label text-ink-secondary hover:bg-hover hover:text-ink",
          open && "bg-hover text-ink",
          className,
        )}
        {...data}
      >
        <EngineLogo type={PROVIDER_ENGINES[provider]} size={12} className="shrink-0" />
        <span data-cv-chat-provider="" className="shrink-0 @max-[26rem]:sr-only">
          {parts.provider}
        </span>
        <span aria-hidden className="shrink-0 text-ink-faint @max-[26rem]:hidden">
          ·
        </span>
        <span className="min-w-0 truncate font-medium text-ink">{parts.model}</span>
        {parts.effort && (
          <>
            <span aria-hidden className="shrink-0 text-ink-faint">
              ·
            </span>
            <span className="shrink-0">{parts.effort}</span>
          </>
        )}
        <IconSlot icon="chevronDown" size={12} className="shrink-0 text-ink-faint" />
      </button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} padding={false}>
        <Fragment key={opened}>
          {menu(() => {
            picked.current = true;
            setOpen(false);
          })}
        </Fragment>
      </Popover>
    </>
  );
}
