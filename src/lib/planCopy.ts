/** The one name for the plans that include the Pro-only features. The plan is "Team", never "Teams". */
export const PRO_AND_TEAM = "Pro and Team";

/** The plain note shown where a Free account meets a Pro feature: no price and no buy button. */
export function planNote(feature: string): string {
  return `${feature} is part of ${PRO_AND_TEAM}.`;
}
