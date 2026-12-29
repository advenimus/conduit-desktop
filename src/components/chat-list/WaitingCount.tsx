import { CountBadge } from "@conduit/design-system";
import { useNeedsYouStore } from "../../stores/needsYouStore";

const MAX_SHOWN = 9;

/** How many questions wait on the user; the count is also the accessible name. Nothing shows when none wait. */
export function useWaitingCount(): number {
  return useNeedsYouStore((s) => s.questions.length);
}

/** The count of waiting questions as a small bubble, for where the chat list is out of sight. */
export default function WaitingCount({ className }: { className?: string }) {
  const count = useWaitingCount();
  if (count === 0) return null;
  return <CountBadge tone="warning" count={count} max={MAX_SHOWN} data-cv-waiting-count={count} className={className} />;
}
