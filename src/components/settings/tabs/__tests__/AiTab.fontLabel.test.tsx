import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AiTab from "../AiTab";
import { useAiStore } from "../../../../stores/aiStore";

vi.mock("../../../../lib/electron", () => ({ invoke: vi.fn(async () => null) }));

describe("AiTab font size", () => {
  it("names its font size for the agent terminal, so it is not mistaken for the Sessions, Terminal one", () => {
    useAiStore.setState({ engineAvailability: {} as never, checkEngineAvailability: async () => {} });
    render(<AiTab settings={{ default_engine: "claude-code", cli_font_size: 14 } as never} setSettings={() => {}} onClose={() => {}} />);
    expect(screen.getByLabelText("Agent terminal font size")).toBeTruthy();
    expect(screen.queryByText("Terminal Font Size")).toBeNull();
  });
});
