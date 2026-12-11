// The model button in a chat's message box and its menu: models per provider, then the effort chips.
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

export async function closePicker(ctx, device) {
  if (!(await pickerOpen(device))) return;
  await device.page.keyboard.press('Escape');
  await ctx.ui.waitFor(async () => !(await pickerOpen(device)), { label: 'the model menu closed' });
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

function readMenu(device) {
  return device.page.evaluate((css) => {
    const menu = document.querySelector(css);
    if (!menu) return null;
    const rows = (provider) => [...menu.querySelectorAll(`[data-cv-chat-model-option][data-provider="${provider}"]`)];
    const group = (provider) => {
      const r = rows(provider);
      const ticked = r.find((el) => el.getAttribute('aria-checked') === 'true');
      return {
        value: ticked ? ticked.getAttribute('data-cv-chat-model-option') : null,
        options: r.map((el) => el.getAttribute('data-cv-chat-model-option')),
        disabled: r.length > 0 && r.every((el) => el.disabled),
        note: menu.querySelector(`[data-cv-chat-model-note="${provider}"]`)?.textContent.trim() ?? null,
      };
    };
    const chips = [...menu.querySelectorAll('[data-cv-chat-effort-option]')];
    const ticked = chips.find((el) => el.getAttribute('aria-checked') === 'true');
    return {
      claude: group('claude'),
      codex: group('codex'),
      effort: chips.length === 0 ? null : { value: ticked?.getAttribute('data-cv-chat-effort-option') ?? null, options: chips.map((el) => el.getAttribute('data-cv-chat-effort-option')), disabled: chips.every((el) => el.disabled) },
      signIn: menu.querySelector('[data-cv-chat-sign-in]')?.textContent.trim() ?? null,
    };
  }, OPEN_MENU);
}

/** The whole menu as it shows now; it is closed again afterwards. */
export async function pickerMenu(ctx, device) {
  await openPicker(ctx, device);
  const menu = await readMenu(device);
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

/** The effort chips ('' is the default): the ticked one, the list and whether they are off; null when the model takes none. */
export async function effortState(ctx, device) {
  return (await pickerMenu(ctx, device))?.effort ?? null;
}

/** Picks a model of `provider` ('' for its default); a model of the other provider switches or starts a new chat. */
export async function chooseModel(ctx, device, provider, value) {
  await openPicker(ctx, device);
  await ctx.ui.clickSelector(device, `${OPEN_MENU} [data-cv-chat-model-option="${value}"][data-provider="${provider}"]`);
  await ctx.ui.waitFor(async () => !(await pickerOpen(device)), { label: 'the model menu closing after the pick' });
}

export async function chooseEffort(ctx, device, value) {
  await openPicker(ctx, device);
  await ctx.ui.clickSelector(device, `${OPEN_MENU} [data-cv-chat-effort-option="${value}"]`);
  await ctx.ui.waitFor(async () => !(await pickerOpen(device)), { label: 'the model menu closing after the effort' });
}
