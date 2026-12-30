import EngineLogo from "./EngineLogo";
import { cx } from "@conduit/design-system";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";
import type { ChatProvider } from "../../lib/chatEvents";

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: "Claude", codex: "Codex" };

/** A chat provider's name after the logo the chat list shows for it; the name alone is what is read out. */
export default function ProviderName({ provider, size = 12, className }: { provider: ChatProvider; size?: number; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1", className)}>
      <span aria-hidden="true" className="inline-flex">
        <EngineLogo type={PROVIDER_ENGINES[provider]} size={size} />
      </span>
      {/* On the baseline, so the name stands level with the words around it and not the logo. */}
      <span className="self-baseline">{PROVIDER_NAMES[provider]}</span>
    </span>
  );
}
