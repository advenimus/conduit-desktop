// Drives the model button of the message box and its menu, as a user would: models and effort that sit
// in a side menu (Effort, More models, the other provider) are reached by opening it from its row.
import { fireEvent, screen } from "@testing-library/react";
import type { ChatProvider } from "../../../lib/chatEvents";

export const pickerButton = () => document.querySelector<HTMLButtonElement>("[data-cv-chat-controls] button[data-cv-chat-model]");

/** The open menu; a menu still playing its close is hidden and not found. */
export const menu = () => screen.getByRole("menu", { name: "Model and effort" });

export function openPicker(): HTMLElement {
  const button = pickerButton();
  if (!button) throw new Error("No model button");
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return menu();
}

const MODEL = (provider: ChatProvider) => `[data-cv-chat-model-option][data-provider="${provider}"]`;

/** The side menu `id` ("effort", "more" or a provider), opened from its row in the menu. */
export function openFlyout(id: string): HTMLElement {
  const shown = openPicker();
  const open = () => document.querySelector<HTMLElement>(`[data-cv-chat-flyout-panel="${id}"]`);
  if (!open()) {
    const row = shown.querySelector<HTMLElement>(`[data-cv-chat-flyout="${id}"]`);
    if (!row) throw new Error(`No ${id} row in the menu`);
    fireEvent.click(row);
  }
  return open()!;
}

/** Where a provider's models can show: the menu, behind More models, and the provider's own side menu. */
function* modelPlaces(provider: ChatProvider): Generator<HTMLElement> {
  const shown = openPicker();
  yield shown;
  for (const id of ["more", provider]) if (shown.querySelector(`[data-cv-chat-flyout="${id}"]`)) yield openFlyout(id);
}

const modelRows = (provider: ChatProvider) => [...modelPlaces(provider)].flatMap((place) => [...place.querySelectorAll<HTMLButtonElement>(MODEL(provider))]);
const effortChips = () => [...openFlyout("effort").querySelectorAll<HTMLButtonElement>("[data-cv-chat-effort-option]")];

/** The models the menu offers for a provider, by value ("" is the provider's default), More models included. */
export function modelValues(provider: ChatProvider): string[] {
  return modelRows(provider).map((r) => r.getAttribute("data-cv-chat-model-option")!);
}

/** A model's row, with the side menu that holds it left open. */
export function modelRow(provider: ChatProvider, value: string): HTMLButtonElement {
  for (const place of modelPlaces(provider)) {
    const row = place.querySelector<HTMLButtonElement>(`${MODEL(provider)}[data-cv-chat-model-option="${value}"]`);
    if (row) return row;
  }
  throw new Error(`No ${provider} model ${value}`);
}

/** The ticked model of a provider; null when none is ticked there. */
export function checkedModel(provider: ChatProvider): string | null {
  return modelRows(provider).find((r) => r.getAttribute("aria-checked") === "true")?.getAttribute("data-cv-chat-model-option") ?? null;
}

export function pickModel(provider: ChatProvider, value: string): void {
  fireEvent.click(modelRow(provider, value));
}

/** The effort levels offered ("" is the default); null when the model takes none. */
export function effortValues(): string[] | null {
  const chips = effortChips();
  return chips.length === 0 ? null : chips.map((c) => c.getAttribute("data-cv-chat-effort-option")!);
}

export function effortChip(value: string): HTMLButtonElement {
  const chip = effortChips().find((c) => c.getAttribute("data-cv-chat-effort-option") === value);
  if (!chip) throw new Error(`No effort ${value}`);
  return chip;
}

export function checkedEffort(): string | null {
  return effortChips().find((c) => c.getAttribute("aria-checked") === "true")?.getAttribute("data-cv-chat-effort-option") ?? null;
}

export function pickEffort(value: string): void {
  fireEvent.click(effortChip(value));
}

export function closePicker(): void {
  const button = pickerButton();
  if (button?.getAttribute("aria-expanded") === "true") fireEvent.click(button);
}
