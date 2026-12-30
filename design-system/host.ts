/** Why a part covers the page. */
export type HostFreezeReason = "dialog" | "popover";

/**
 * What the app around the parts does while one of them covers the page. Each hold returns its release.
 * An app sets its host once, before the first render; without one, holds do nothing and the parts work in any web page.
 */
export interface DesignHost {
  holdFreeze: (reason: HostFreezeReason, label?: string) => () => void;
  holdDialogOpen: () => () => void;
}

const nothingToRelease = (): void => {};

const PLAIN_PAGE: DesignHost = {
  holdFreeze: () => nothingToRelease,
  holdDialogOpen: () => nothingToRelease,
};

let current: DesignHost = PLAIN_PAGE;

export function setDesignHost(host: DesignHost): void {
  current = host;
}

export function designHost(): DesignHost {
  return current;
}
