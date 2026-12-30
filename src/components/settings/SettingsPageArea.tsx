import { useState, type ReactNode } from "react";

/**
 * The scrolling page beside the settings nav. Its pages get their values after they are drawn, and a control
 * must not slide or fade into a value that was only loaded. So nothing on it transitions until the person
 * presses something here. A press lands before the change it makes, so their own changes move as ever.
 */
export function SettingsPageArea({ children }: { children: ReactNode }) {
  const [touched, setTouched] = useState(false);
  const touch = () => setTouched(true);
  return (
    <div
      data-cv-settings-page=""
      data-untouched={touched ? undefined : ""}
      onPointerDownCapture={touch}
      onKeyDownCapture={touch}
      className="min-w-0 flex-1 overflow-y-auto border-l border-hairline py-6 pr-4 pl-6 text-body text-ink-secondary [scrollbar-gutter:stable] data-untouched:**:transition-none"
    >
      {children}
    </div>
  );
}
