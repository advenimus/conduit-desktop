import EngineLogo from "./EngineLogo";
import type { ChatProvider } from "../../lib/chatEvents";
import type { IconComponent } from "@conduit/design-system/icons";

/** Each provider's logo as an icon, for places that take one (an empty state's large icon); one stable component per provider. */
export const PROVIDER_LOGO_ICONS: Readonly<Record<ChatProvider, IconComponent>> = {
  claude: ({ size, className }) => <EngineLogo type="claude-code" size={size} className={className} />,
  codex: ({ size, className }) => <EngineLogo type="codex" size={size} className={className} />,
};
