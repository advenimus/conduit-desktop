/**
 * Where a web asset's login may be filled into a page. The Autofill button fills a tab the user
 * drives on any page. A tab an agent opened or drove (and any popup it opened) is filled only while
 * its page is on the site saved on the entry, the same match the secret typing rule uses. Filling on
 * page load, with no click, needs the page on the saved site, and on the entry's login address
 * pattern too when the entry has one.
 */

import { pageMatchesSite } from '../secrets/secret-typing-rule.js';
import { usableLoginPattern } from './login-pattern.js';
import type { LoginPatternMatcher } from './login-pattern-match.js';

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

/**
 * `target` is read again after the pattern runs: the fill goes ahead only on the page that was
 * checked. A pattern that is not usable is not used; one that runs out of time matches nothing.
 */
export async function mayAutoFillLogin(target: () => FillTarget, rule: AutoFillRule, matcher: LoginPatternMatcher): Promise<boolean> {
  const checked = target();
  if (!pageMatchesSite(checked.page, rule.site)) return false;
  const pattern = usableLoginPattern(rule.loginUrlPattern);
  if (pattern !== null && !(await matcher.matches(pattern, checked.page))) return false;
  return target().page === checked.page;
}
