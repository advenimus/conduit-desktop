/**
 * Where a web asset's login may be filled into a page. The Autofill button fills a tab the user
 * drives on any page. A tab an agent opened or drove (and any popup it opened) is filled only while
 * its page is on the site saved on the entry, the same match the secret typing rule uses. Filling on
 * page load, with no click, needs the page on the saved site or on the entry's login address pattern.
 */

import { pageMatchesSite } from '../secrets/secret-typing-rule.js';

export interface FillTarget {
  readonly agentDriven: boolean;
  /** The address of the page loaded in the tab now. */
  readonly page: string | null;
}

export interface AutoFillRule {
  /** The address saved on the entry. */
  readonly site: string | null;
  /** The entry's login address pattern (a regular expression), if set. */
  readonly loginUrlPattern?: string | null;
}

export function mayFillLogin(target: FillTarget, site: string | null): boolean {
  return !target.agentDriven || pageMatchesSite(target.page, site);
}

function matchesLoginPattern(page: string | null, pattern: string | null | undefined): boolean {
  if (!page || !pattern) return false;
  try {
    return new RegExp(pattern).test(page);
  } catch {
    return false;
  }
}

export function mayAutoFillLogin(target: FillTarget, rule: AutoFillRule): boolean {
  if (!mayFillLogin(target, rule.site)) return false;
  return pageMatchesSite(target.page, rule.site) || matchesLoginPattern(target.page, rule.loginUrlPattern);
}
