import { Banner, cx, type BannerAction, type BannerTone } from "@conduit/design-system";

export type { BannerAction };

interface SyncBannerProps {
  tone: BannerTone;
  text: string;
  actions: readonly BannerAction[];
  /** Adds a close button at the end. */
  onDismiss?: () => void;
}

// Banners stand one under the other. The first makes room for the macOS window buttons, so all of them start there.
const START = "pl-(--cv-window-controls-w)";

/** Full-width status strip above the main area (spec 3.8), marked for the title bar rules. The primary action stays a filled button (D-27). */
export default function SyncBanner({ tone, text, actions, onDismiss }: SyncBannerProps) {
  return (
    <Banner tone={tone} actions={actions} onDismiss={onDismiss} className={cx("shrink-0", START)} data-cv-top-banner="">
      {text}
    </Banner>
  );
}
