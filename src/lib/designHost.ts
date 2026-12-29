import type { DesignHost } from "@conduit/design-system";
import { holdDialogOpen } from "./dialogPresence";
import { acquireFreeze } from "./native-freeze";

/** Conduit's side of the design system's plug. Every window sets it before its first render. */
export const conduitHost: DesignHost = { holdFreeze: acquireFreeze, holdDialogOpen };
