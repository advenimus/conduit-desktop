/**
 * Where a web asset's login may be filled into a page. A tab the user drives is filled as it always
 * was. A tab an agent opened or drove (and any popup it opened) is filled only while its page is on
 * the site saved on the entry, the same match the secret typing rule uses.
 */

import { pageMatchesSite } from '../secrets/secret-typing-rule.js';

export interface FillTarget {
  readonly agentDriven: boolean;
  /** The address of the page loaded in the tab now. */
  readonly page: string | null;
}

export function mayFillLogin(target: FillTarget, site: string | null): boolean {
  return !target.agentDriven || pageMatchesSite(target.page, site);
}
