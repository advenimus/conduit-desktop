/** Escape in the message box stops a running reply, after any open menu, and never while an input method composes. */
import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ChatComposer from "../ChatComposer";
import { useLayer } from "@conduit/design-system";

function box(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
}

function composer(onStop?: () => void, onSend: (text: string) => Promise<boolean> = async () => true) {
  return <ChatComposer draftKey="chat-1" placeholder="Message" busy={onStop !== undefined} ended={false} error={null} onSend={onSend} onStop={onStop} />;
}

function OpenMenu({ onEscape }: { onEscape: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer({ ref, onEscape });
  return <div ref={ref} role="menu" />;
}

describe("Escape in the message box", () => {
  it("stops the running reply", () => {
    const onStop = vi.fn();
    render(composer(onStop));
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("does nothing when no reply runs", () => {
    const onSend = vi.fn(async () => true);
    render(composer(undefined, onSend));
    fireEvent.change(box(), { target: { value: "draft" } });
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box().value).toBe("draft");
  });

  it("leaves the key to an input method that is composing", () => {
    const onStop = vi.fn();
    render(composer(onStop));
    fireEvent.keyDown(box(), { key: "Escape", isComposing: true });
    expect(onStop).not.toHaveBeenCalled();
  });

  it("stops once when the key is held down", () => {
    const onStop = vi.fn();
    render(composer(onStop));
    fireEvent.keyDown(box(), { key: "Escape" });
    fireEvent.keyDown(box(), { key: "Escape", repeat: true });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("closes an open menu first and stops nothing", () => {
    const onStop = vi.fn();
    const close = vi.fn();
    const { rerender } = render(
      <>
        {composer(onStop)}
        <OpenMenu onEscape={close} />
      </>,
    );
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
    rerender(composer(onStop));
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
