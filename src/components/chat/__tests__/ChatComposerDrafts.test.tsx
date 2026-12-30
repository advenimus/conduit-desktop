/** The message box keeps a draft per chat, and a failed send puts the message ahead of newer typing. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ChatComposer from "../ChatComposer";

function box(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
}

function composer(draftKey: string, onSend: (text: string) => Promise<boolean> = async () => true) {
  return <ChatComposer draftKey={draftKey} placeholder="Message" busy={false} ended={false} error={null} onSend={onSend} />;
}

function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
}

describe("drafts in the message box", () => {
  it("keeps each chat's draft while another chat shows", () => {
    const { rerender } = render(composer("chat-1"));
    type("half a thought");
    rerender(composer("chat-2"));
    expect(box().value).toBe("");
    type("other chat");
    rerender(composer("chat-1"));
    expect(box().value).toBe("half a thought");
    rerender(composer("chat-2"));
    expect(box().value).toBe("other chat");
  });

  it("puts a failed message back when the box is still empty", async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const onSend = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    render(composer("chat-1", onSend));
    type("hello");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("");
    await act(async () => finish(false));
    expect(box().value).toBe("hello");
  });

  it("puts a failed message ahead of what was typed since", async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const onSend = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    render(composer("chat-1", onSend));
    type("hello");
    fireEvent.keyDown(box(), { key: "Enter" });
    type("something newer");
    await act(async () => finish(false));
    expect(box().value).toBe("hello\n\nsomething newer");
  });

  it("returns a failed message to its own chat's draft after another chat showed", async () => {
    let finish: (ok: boolean) => void = () => undefined;
    const onSend = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const { rerender } = render(composer("chat-1", onSend));
    type("hello");
    fireEvent.keyDown(box(), { key: "Enter" });
    rerender(composer("chat-2", onSend));
    await act(async () => finish(false));
    expect(box().value).toBe("");
    rerender(composer("chat-1", onSend));
    expect(box().value).toBe("hello");
  });
});
