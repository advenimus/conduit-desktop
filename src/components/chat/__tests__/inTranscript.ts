import { screen } from "@testing-library/react";

/** The element in the conversation that holds the text; the chat's name in the header can hold the same words. */
export async function inTranscript(text: string): Promise<HTMLElement | undefined> {
  const found = await screen.findAllByText(text);
  return found.find((el) => el.closest("[data-cv-chat-transcript]") !== null);
}

export function allInTranscript(text: string): HTMLElement[] {
  return screen.queryAllByText(text).filter((el) => el.closest("[data-cv-chat-transcript]") !== null);
}
