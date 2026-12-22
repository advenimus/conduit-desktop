/**
 * MCP interaction methods for web sessions.
 *
 * Standalone functions extracted from WebSessionManager to keep
 * the manager file focused on session lifecycle and tab management.
 * Each function handles both WebView2 (via pipe) and Chromium (via
 * WebContentsView) code paths.
 */

import type { WebContentsView } from 'electron';
import { ROOM_FOR_SECRET, type HideSecrets } from '../secrets/hide-secrets.js';
import type { WebView2Scripts } from './webview2-session.js';
import { sendAgentInput } from './agent-input.js';
import { COPY_GUARD_WORLD } from './copy-guard.js';
import { fieldFillScript } from './field-fill.js';
import { finite, wv2ClickScript, wv2DragScript, wv2MoveScript, wv2ScrollScript } from './page-input-scripts.js';

// ──────────────────────────────────────────────────────────────
//  Click
// ──────────────────────────────────────────────────────────────

export function webClick(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  x: number,
  y: number,
  button: 'left' | 'right' | 'middle' = 'left',
  doubleClick = false,
): void {
  if (wv2) {
    wv2.executeScript(wv2ClickScript(x, y, button, doubleClick)).catch(() => {});
    return;
  }
  finite(x, 'x');
  finite(y, 'y');

  if (!view) throw new Error('No webview available');
  const btnMap = { left: 'left', right: 'right', middle: 'middle' } as const;
  const electronBtn = btnMap[button] ?? 'left';

  sendAgentInput(view.webContents, { type: 'mouseDown', x, y, button: electronBtn, clickCount: 1 });
  sendAgentInput(view.webContents, { type: 'mouseUp', x, y, button: electronBtn, clickCount: 1 });

  if (doubleClick) {
    sendAgentInput(view.webContents, { type: 'mouseDown', x, y, button: electronBtn, clickCount: 2 });
    sendAgentInput(view.webContents, { type: 'mouseUp', x, y, button: electronBtn, clickCount: 2 });
  }
}

// ──────────────────────────────────────────────────────────────
//  Type text
// ──────────────────────────────────────────────────────────────

export async function webTypeText(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  text: string,
): Promise<void> {
  if (wv2) {
    await wv2.executeScript(
      `(function(){var el=document.activeElement;if(el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.isContentEditable)){document.execCommand('insertText',false,${JSON.stringify(text)})}})()`,
    );
    return;
  }

  if (!view) throw new Error('No webview available');
  await view.webContents.insertText(text);
}

// ──────────────────────────────────────────────────────────────
//  Send key
// ──────────────────────────────────────────────────────────────

export type KeyModifier = 'shift' | 'control' | 'alt' | 'meta';

/** The modifiers a key press is sent with; names it does not know are dropped. */
export function electronModifiersOf(modifiers: readonly string[]): KeyModifier[] {
  const out: KeyModifier[] = [];
  for (const m of modifiers) {
    const lower = m.toLowerCase();
    if (lower === 'ctrl' || lower === 'control') out.push('control');
    else if (lower === 'shift') out.push('shift');
    else if (lower === 'alt') out.push('alt');
    else if (lower === 'meta' || lower === 'cmd' || lower === 'command') out.push('meta');
  }
  return out;
}

export function webSendKey(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  key: string,
  modifiers: string[] = [],
  action: 'press' | 'down' | 'up' = 'press',
): void {
  if (wv2) {
    const mods = modifiers.map(m => m.toLowerCase());
    const eventInit = JSON.stringify({
      bubbles: true,
      key,
      ctrlKey: mods.includes('ctrl') || mods.includes('control'),
      shiftKey: mods.includes('shift'),
      altKey: mods.includes('alt'),
      metaKey: mods.includes('meta') || mods.includes('cmd'),
    });
    if (action === 'down' || action === 'press') {
      wv2.executeScript(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',${eventInit}))`).catch(() => {});
    }
    if (action === 'up' || action === 'press') {
      wv2.executeScript(`document.activeElement?.dispatchEvent(new KeyboardEvent('keyup',${eventInit}))`).catch(() => {});
    }
    return;
  }

  if (!view) throw new Error('No webview available');

  const electronModifiers = electronModifiersOf(modifiers);
  const keyCode = key as string;

  if (action === 'down' || action === 'press') {
    sendAgentInput(view.webContents, { type: 'keyDown', keyCode, modifiers: electronModifiers });
  }
  if (action === 'up' || action === 'press') {
    sendAgentInput(view.webContents, { type: 'keyUp', keyCode, modifiers: electronModifiers });
  }
}

// ──────────────────────────────────────────────────────────────
//  Mouse move
// ──────────────────────────────────────────────────────────────

export function webMouseMove(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  x: number,
  y: number,
): void {
  if (wv2) {
    wv2.executeScript(wv2MoveScript(x, y)).catch(() => {});
    return;
  }

  if (!view) throw new Error('No webview available');
  sendAgentInput(view.webContents, { type: 'mouseMove', x: finite(x, 'x'), y: finite(y, 'y') });
}

// ──────────────────────────────────────────────────────────────
//  Mouse drag
// ──────────────────────────────────────────────────────────────

export function webMouseDrag(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  button: 'left' | 'right' | 'middle' = 'left',
): void {
  if (wv2) {
    wv2.executeScript(wv2DragScript(fromX, fromY, toX, toY, button)).catch(() => {});
    return;
  }
  for (const [value, name] of [[fromX, 'from_x'], [fromY, 'from_y'], [toX, 'to_x'], [toY, 'to_y']] as const) finite(value, name);

  if (!view) throw new Error('No webview available');

  const wc = view.webContents;
  const steps = 10;

  sendAgentInput(wc, { type: 'mouseMove', x: fromX, y: fromY });
  sendAgentInput(wc, { type: 'mouseDown', x: fromX, y: fromY, button, clickCount: 1 });

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ix = Math.round(fromX + (toX - fromX) * t);
    const iy = Math.round(fromY + (toY - fromY) * t);
    sendAgentInput(wc, { type: 'mouseMove', x: ix, y: iy, button });
  }

  sendAgentInput(wc, { type: 'mouseUp', x: toX, y: toY, button, clickCount: 1 });
}

// ──────────────────────────────────────────────────────────────
//  Mouse scroll
// ──────────────────────────────────────────────────────────────

export function webMouseScroll(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  x: number,
  y: number,
  deltaX: number,
  deltaY: number,
): void {
  if (wv2) {
    wv2.executeScript(wv2ScrollScript(deltaX, deltaY)).catch(() => {});
    return;
  }
  for (const [value, name] of [[x, 'x'], [y, 'y'], [deltaX, 'delta_x'], [deltaY, 'delta_y']] as const) finite(value, name);

  if (!view) throw new Error('No webview available');
  sendAgentInput(view.webContents, { type: 'mouseWheel', x, y, deltaX, deltaY });
}

// ──────────────────────────────────────────────────────────────
//  Fill input (CSS selector)
// ──────────────────────────────────────────────────────────────

/** Whether a field was filled; 'not_password' when only a password field may be and this is not one. */
export type FillOutcome = boolean | 'not_password';

export interface FillDone {
  readonly outcome: FillOutcome;
  /** The value went into a password field, and Conduit's world noted it (field-fill.ts). */
  readonly passwordField: boolean;
}

const PASSWORD_CHECK = `if(onlyPassword&&!(el instanceof HTMLInputElement&&el.type==='password'))return 'not_password';`;

export async function webFillInput(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  selector: string,
  value: string,
  passwordFieldOnly = false,
): Promise<FillDone> {
  const onlyPassword = passwordFieldOnly ? 'true' : 'false';
  if (wv2) {
    const result = await wv2.executeScript(
      `(function(){var onlyPassword=${onlyPassword};var el=document.querySelector(${JSON.stringify(selector)});if(!el)return false;${PASSWORD_CHECK}var v=${JSON.stringify(value)};var s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')||Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value');if(s&&s.set){s.set.call(el,v)}else{el.value=v}el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`,
    );
    return { outcome: result as FillOutcome, passwordField: false };
  }

  if (!view) throw new Error('No webview available');
  const done = (await view.webContents.executeJavaScriptInIsolatedWorld(COPY_GUARD_WORLD, [{ code: fieldFillScript(selector, value, passwordFieldOnly) }])) as {
    filled: FillOutcome;
    password: boolean;
  };
  return { outcome: done.filled, passwordField: done.password === true };
}

// ──────────────────────────────────────────────────────────────
//  Get interactive elements
// ──────────────────────────────────────────────────────────────

const ELEMENT_TEXT_CHARS = 100;
const ELEMENT_TEXT_READ = ELEMENT_TEXT_CHARS + ROOM_FOR_SECRET;

const DISCOVER_ELEMENTS_SCRIPT = `(function(){var results={buttons:[],links:[],inputs:[],selects:[]};function getRect(el){var r=el.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}}function getText(el){return(el.innerText||el.textContent||'').trim().slice(0,${ELEMENT_TEXT_READ})}document.querySelectorAll('button,[role="button"],input[type="submit"],input[type="button"]').forEach(function(el){if(el.offsetParent===null)return;results.buttons.push({text:getText(el),selector:el.tagName.toLowerCase()+(el.id?'#'+el.id:''),bounds:getRect(el),disabled:el.disabled||false})});document.querySelectorAll('a[href]').forEach(function(el){if(el.offsetParent===null)return;results.links.push({text:getText(el),href:el.href,bounds:getRect(el)})});document.querySelectorAll('input,textarea').forEach(function(el){if(el.offsetParent===null)return;results.inputs.push({type:el.type||'text',name:el.name||'',placeholder:el.placeholder||'',selector:el.tagName.toLowerCase()+(el.id?'#'+el.id:''),value:el.value?'[filled]':'',bounds:getRect(el)})});document.querySelectorAll('select').forEach(function(el){if(el.offsetParent===null)return;var opts=Array.from(el.options).map(function(o){return{value:o.value,text:o.text,selected:o.selected}});results.selects.push({name:el.name||'',selector:el.tagName.toLowerCase()+(el.id?'#'+el.id:''),options:opts,bounds:getRect(el)})});return results})()`;

function shortText(text: string, hide: HideSecrets): string {
  const hidden = hide(text);
  // Of a text that was not read to its end, the last part may be the start of a secret.
  const known = text.length < ELEMENT_TEXT_READ ? hidden.length : Math.max(0, hidden.length - ROOM_FOR_SECRET);
  return hidden.slice(0, Math.min(ELEMENT_TEXT_CHARS, known));
}

export async function webGetInteractiveElements(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  hide: HideSecrets,
): Promise<unknown> {
  if (!wv2 && !view) throw new Error('No webview available');
  const found = (await (wv2 ? wv2.executeScript(DISCOVER_ELEMENTS_SCRIPT) : view!.webContents.executeJavaScript(DISCOVER_ELEMENTS_SCRIPT))) as
    | Partial<Record<'buttons' | 'links', { text: string }[]>>
    | null;
  const short = <T extends { text: string }>(elements: T[] = []) => elements.map((element) => ({ ...element, text: shortText(element.text, hide) }));
  return found && { ...found, buttons: short(found.buttons), links: short(found.links) };
}

// ──────────────────────────────────────────────────────────────
//  Execute JS
// ──────────────────────────────────────────────────────────────

export async function webExecuteJs(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  code: string,
): Promise<unknown> {
  if (wv2) return wv2.executeScript(code);
  if (!view) throw new Error('No webview available');
  return view.webContents.executeJavaScript(code);
}

// ──────────────────────────────────────────────────────────────
//  Read content
// ──────────────────────────────────────────────────────────────

export async function webReadContent(
  wv2: WebView2Scripts | undefined,
  view: WebContentsView | undefined,
  selector?: string,
  format?: string,
): Promise<string> {
  const fmt = format ?? 'text';
  let js: string;

  if (selector) {
    const safe = JSON.stringify(selector);
    js = fmt === 'html'
      ? `(function(){var el=document.querySelector(${safe});return el?el.outerHTML:''})()`
      : `(function(){var el=document.querySelector(${safe});return el?el.innerText:''})()`;
  } else {
    js = fmt === 'html' ? `document.documentElement.outerHTML` : `document.body.innerText`;
  }

  if (wv2) {
    const result = await wv2.executeScript(js);
    return typeof result === 'string' ? result : JSON.stringify(result);
  }

  if (!view) throw new Error('No webview available');
  return view.webContents.executeJavaScript(js);
}
