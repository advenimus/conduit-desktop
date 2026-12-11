// Drives the model button of the message box and its menu, as a user would.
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

const modelRows = (provider: ChatProvider) => [...menu().querySelectorAll<HTMLButtonElement>(`[data-cv-chat-model-option][data-provider="${provider}"]`)];
const effortChips = () => [...menu().querySelectorAll<HTMLButtonElement>("[data-cv-chat-effort-option]")];

/** The models the menu offers for a provider, by value ("" is the provider's default). */
export function modelValues(provider: ChatProvider): string[] {
  openPicker();
  return modelRows(provider).map((r) => r.getAttribute("data-cv-chat-model-option")!);
}

export function modelRow(provider: ChatProvider, value: string): HTMLButtonElement {
  openPicker();
  const row = modelRows(provider).find((r) => r.getAttribute("data-cv-chat-model-option") === value);
  if (!row) throw new Error(`No ${provider} model ${value}`);
  return row;
}

/** The ticked model of a provider; null when none is ticked there. */
export function checkedModel(provider: ChatProvider): string | null {
  openPicker();
  return modelRows(provider).find((r) => r.getAttribute("aria-checked") === "true")?.getAttribute("data-cv-chat-model-option") ?? null;
}

export function pickModel(provider: ChatProvider, value: string): void {
  fireEvent.click(modelRow(provider, value));
}

/** The effort levels offered ("" is the default); null when the model takes none. */
export function effortValues(): string[] | null {
  openPicker();
  const chips = effortChips();
  return chips.length === 0 ? null : chips.map((c) => c.getAttribute("data-cv-chat-effort-option")!);
}

export function effortChip(value: string): HTMLButtonElement {
  openPicker();
  const chip = effortChips().find((c) => c.getAttribute("data-cv-chat-effort-option") === value);
  if (!chip) throw new Error(`No effort ${value}`);
  return chip;
}

export function checkedEffort(): string | null {
  openPicker();
  return effortChips().find((c) => c.getAttribute("aria-checked") === "true")?.getAttribute("data-cv-chat-effort-option") ?? null;
}

export function pickEffort(value: string): void {
  fireEvent.click(effortChip(value));
}

export function closePicker(): void {
  const button = pickerButton();
  if (button?.getAttribute("aria-expanded") === "true") fireEvent.click(button);
}
