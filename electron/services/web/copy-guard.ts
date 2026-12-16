/**
 * Keeps a secret typed into a page off the clipboard while the page holds it. The guard runs in a
 * world of its own (the page's scripts and the agent's page scripts can't reach it) and cancels a
 * copy or cut whose text holds a typed value: the page's own "copy" button (`execCommand`), a copy
 * shortcut, or the context menu. Other copies are left alone. The asynchronous clipboard API is
 * refused for such a page by the permission policy. The guard ends with the page.
 */

/** A world of the page's own for Conduit's guard; Electron uses 0 for the page and 999 for preloads. */
export const COPY_GUARD_WORLD = 1801;

const GUARD = `(function (added) {
  var g = window.__conduitCopyGuard;
  if (g) { g.values.push.apply(g.values, added); return; }
  g = window.__conduitCopyGuard = { values: added.slice() };
  var holds = function (text) {
    if (typeof text !== 'string' || text === '') return false;
    for (var i = 0; i < g.values.length; i++) if (text.indexOf(g.values[i]) !== -1) return true;
    return false;
  };
  var selected = function () {
    var a = document.activeElement;
    if (a && typeof a.selectionStart === 'number' && typeof a.value === 'string') {
      try { return a.value.substring(a.selectionStart, a.selectionEnd); } catch (e) { return ''; }
    }
    var s = window.getSelection();
    return s ? s.toString() : '';
  };
  var guard = function (event) {
    var data = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
    if (!(event.defaultPrevented ? holds(data) : holds(selected()))) return;
    if (event.clipboardData) event.clipboardData.clearData();
    event.preventDefault();
  };
  window.addEventListener('copy', guard);
  window.addEventListener('cut', guard);
})`;

/** The script that starts the guard, or adds `values` to one already running in the page. */
export function copyGuardScript(values: readonly string[]): string {
  return `${GUARD}(${JSON.stringify(values.filter((v) => v !== ''))});`;
}
