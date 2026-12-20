// The model button in a chat's message box and its menu: the chat's own provider's current models, then
// rows that open a side menu: Effort, More models (older Claude models) and, in a new chat, the other provider.
// Each helper opens the menu when it is closed, reads or clicks in it, and leaves it as a pick leaves it.

const CHAT = '[data-cv-chat]';
export const PICKER = `${CHAT} [data-cv-chat-controls] button[data-cv-chat-model]`;
const OPEN_MENU = 'body > div:not([aria-hidden="true"]) [data-cv-chat-model-menu]';

function pickerOpen(device) {
  return device.page.evaluate((css) => document.querySelector(css)?.getAttribute('aria-expanded') === 'true', PICKER);
}

export async function openPicker(ctx, device) {
  if (!(await pickerOpen(device))) await ctx.ui.clickSelector(device, PICKER);
  await ctx.ui.waitFor(() => ctx.ui.exists(device, OPEN_MENU), { label: 'the model menu open' });
}

/** Escape closes an open side menu first, then the menu. */
export async function closePicker(ctx, device) {
  await ctx.ui.waitFor(async () => {
    if (!(await pickerOpen(device))) return true;
    await device.page.keyboard.press('Escape');
    return false;
  }, { label: 'the model menu closed' });
}

/** What the model button says, without opening it: provider, model and effort values and its text. */
export function pickerButton(device) {
  return device.page.evaluate((css) => {
    const b = document.querySelector(css);
    if (!b) return null;
    return {
      provider: b.querySelector('[data-cv-chat-provider]')?.textContent.trim() ?? null,
      model: b.getAttribute('data-cv-chat-model'),
      effort: b.getAttribute('data-cv-chat-effort'),
      text: b.innerText.replace(/\s+/g, ' ').trim(),
    };
  }, PICKER);
}

const FLYOUT_PANEL = (id) => `body > div:not([aria-hidden="true"]) [data-cv-chat-flyout-panel="${id}"]`;

/** Opens the side menu `id` ('effort', 'more', 'claude' or 'codex') from its row; false when the menu has no such row. */
export async function openFlyout(ctx, device, id) {
  await openPicker(ctx, device);
  if (await ctx.ui.exists(device, FLYOUT_PANEL(id))) return true;
  if (!(await ctx.ui.exists(device, `${OPEN_MENU} [data-cv-chat-flyout="${id}"]`))) return false;
  await ctx.ui.clickSelector(device, `${OPEN_MENU} [data-cv-chat-flyout="${id}"]`);
  await ctx.ui.waitFor(() => ctx.ui.exists(device, FLYOUT_PANEL(id)), { label: `the ${id} side menu open` });
  return true;
}

function readRows(device, scope, provider) {
  return device.page.evaluate(({ scope, provider }) => {
    const root = document.querySelector(scope);
    if (!root) return [];
    return [...root.querySelectorAll(`[data-cv-chat-model-option][data-provider="${provider}"]`)].map((el) => ({
      value: el.getAttribute('data-cv-chat-model-option'),
      checked: el.getAttribute('aria-checked') === 'true',
      disabled: el.disabled,
    }));
  }, { scope, provider });
}

function readNotes(device) {
  return device.page.evaluate(() => {
    const shown = 'body > div:not([aria-hidden="true"])';
    const text = (css) => document.querySelector(`${shown} ${css}`)?.textContent.trim() ?? null;
    return { claude: text('[data-cv-chat-model-note="claude"]'), codex: text('[data-cv-chat-model-note="codex"]'), signIn: text('[data-cv-chat-sign-in]') };
  });
}

async function readGroup(ctx, device, provider) {
  const rows = [...(await readRows(device, OPEN_MENU, provider))];
  let { [provider]: note } = await readNotes(device);
  for (const id of ['more', provider]) {
    if (!(await openFlyout(ctx, device, id))) continue;
    rows.push(...(await readRows(device, FLYOUT_PANEL(id), provider)));
    note ??= (await readNotes(device))[provider];
  }
  const ticked = rows.find((r) => r.checked);
  return { value: ticked ? ticked.value : null, options: rows.map((r) => r.value), disabled: rows.length > 0 && rows.every((r) => r.disabled), note };
}

async function readEffort(ctx, device) {
  await openFlyout(ctx, device, 'effort');
  return device.page.evaluate((css) => {
    const chips = [...document.querySelectorAll(`${css} [data-cv-chat-effort-option]`)];
    const ticked = chips.find((el) => el.getAttribute('aria-checked') === 'true');
    return chips.length === 0 ? null : { value: ticked?.getAttribute('data-cv-chat-effort-option') ?? null, options: chips.map((el) => el.getAttribute('data-cv-chat-effort-option')), disabled: chips.every((el) => el.disabled) };
  }, FLYOUT_PANEL('effort'));
}

async function readMenu(ctx, device) {
  if (!(await ctx.ui.exists(device, OPEN_MENU))) return null;
  const { signIn } = await readNotes(device);
  return { claude: await readGroup(ctx, device, 'claude'), codex: await readGroup(ctx, device, 'codex'), effort: await readEffort(ctx, device), signIn };
}

/** The whole menu as it shows now; it is closed again afterwards. */
export async function pickerMenu(ctx, device) {
  await openPicker(ctx, device);
  const menu = await readMenu(ctx, device);
  await closePicker(ctx, device);
  return menu;
}

/** The models offered for the chat's own provider (or `provider`): the ticked value ('' is the default) and the list. */
export async function modelState(ctx, device, provider) {
  const own = provider ?? (await pickerButton(device))?.provider?.toLowerCase();
  const menu = await pickerMenu(ctx, device);
  if (!menu || !own) return null;
  const { value, options, disabled } = menu[own];
  return { value, options, disabled };
}

/** The effort levels ('' is the default): the ticked one, the list and whether they are off; null when the model takes none. */
export async function effortState(ctx, device) {
  return (await pickerMenu(ctx, device))?.effort ?? null;
}

/** Picks a model of `provider` ('' for its default); a model of the other provider, listed only in a new chat, switches it. */
export async function chooseModel(ctx, device, provider, value) {
  await openPicker(ctx, device);
  const option = `[data-cv-chat-model-option="${value}"][data-provider="${provider}"]`;
  let scope = OPEN_MENU;
  for (const id of ['more', provider]) {
    if (await ctx.ui.exists(device, `${scope} ${option}`)) break;
    if (await openFlyout(ctx, device, id)) scope = FLYOUT_PANEL(id);
  }
  await ctx.ui.clickSelector(device, `${scope} ${option}`);
  await ctx.ui.waitFor(async () => !(await pickerOpen(device)), { label: 'the model menu closing after the pick' });
}

export async function chooseEffort(ctx, device, value) {
  await openFlyout(ctx, device, 'effort');
  await ctx.ui.clickSelector(device, `${FLYOUT_PANEL('effort')} [data-cv-chat-effort-option="${value}"]`);
  await ctx.ui.waitFor(async () => !(await pickerOpen(device)), { label: 'the model menu closing after the effort' });
}
