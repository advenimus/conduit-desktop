/** Window x a little inside the Vaults panel's left edge, for right-clicks. */
export const panelX = (d) => d.page.evaluate(() => document.querySelector('[data-sidebar-panel]').getBoundingClientRect().left + 80);
