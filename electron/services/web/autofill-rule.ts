/**
 * Where a web asset's login may be filled into a page. The Autofill button fills a tab the user
 * drives on any page. A tab an agent opened or drove (and any popup it opened) is filled only while
 * its page is on the site saved on the entry, the same match the secret typing rule uses. Filling on
 * page load, with no click, needs the page on the saved site, and on the entry's login address
 * pattern too when the entry has one.
 */

import { pageMatchesSite } from '../secrets/secret-typing-rule.js';

/** Entries are shared, so a pattern is someone else's input: it runs in the main process only within these sizes. */
export const LOGIN_PATTERN_MAX_LENGTH = 256;
export const LOGIN_PATTERN_MAX_PAGE_LENGTH = 2048;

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

/** The entry's login address pattern, or null when it is unset, too long, or not a valid expression. */
export function loginPatternOf(pattern: string | null | undefined): RegExp | null {
  if (!pattern || pattern.length > LOGIN_PATTERN_MAX_LENGTH) return null;
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

/** Whether the page is on the login pattern. A page address longer than the cap matches nothing. */
export function pageMatchesLoginPattern(page: string | null, pattern: RegExp): boolean {
  if (!page || page.length > LOGIN_PATTERN_MAX_PAGE_LENGTH) return false;
  return pattern.test(page);
}

export function mayFillLogin(target: FillTarget, site: string | null): boolean {
  return !target.agentDriven || pageMatchesSite(target.page, site);
}

export function mayAutoFillLogin(target: FillTarget, rule: AutoFillRule): boolean {
  if (!pageMatchesSite(target.page, rule.site)) return false;
  const pattern = loginPatternOf(rule.loginUrlPattern);
  return pattern === null || pageMatchesLoginPattern(target.page, pattern);
}
