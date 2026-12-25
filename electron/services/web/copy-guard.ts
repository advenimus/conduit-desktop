/**
 * Keeps a secret typed into a page off the clipboard while the page holds it and an agent reached it
 * (page-secret.ts). The guard runs in a world of its own (the page's scripts and the agent's page
 * scripts can't reach it) and cancels a copy or cut whose text holds a typed value: the page's own
 * "copy" button (`execCommand`), a copy shortcut, or the context menu. It looks first, before any of
 * the page's handlers: a selection that holds a value stops the copy there, so a handler that stops
 * the event on its way can't let it through. A handler that puts text in the copy itself is looked at
 * after it runs, on every element the copy passes and again at the window. Other copies are left alone. The
 * asynchronous clipboard API is refused for such a page by the permission policy. The guard ends with
 * the page.
 */

import { partsToFind } from '../secrets/secret-variants.js';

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
  var cancel = function (event) {
    if (event.clipboardData) event.clipboardData.clearData();
    event.preventDefault();
  };
  var put = function (event) {
    return event.clipboardData ? event.clipboardData.getData('text/plain') : '';
  };
  var after = function (event) {
    if (event.defaultPrevented ? holds(put(event)) : holds(selected())) cancel(event);
  };
  var first = function (event) {
    if (holds(selected())) {
      cancel(event);
      event.stopImmediatePropagation();
      return;
    }
    var path = event.composedPath();
    for (var i = 0; i < path.length; i++) {
      if (path[i] !== window && path[i].addEventListener) path[i].addEventListener(event.type, after, { once: true });
    }
  };
  ['copy', 'cut'].forEach(function (type) {
    window.addEventListener(type, first, true);
    window.addEventListener(type, after);
  });
})`;

/** The script that starts the guard, or adds `values` to one already running in the page. */
export function copyGuardScript(values: readonly string[]): string {
  return `${GUARD}(${JSON.stringify(values.flatMap(partsToFind))});`;
}
