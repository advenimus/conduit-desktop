import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { Settings } from "../../SettingsHelpers";
import NotificationsSetting from "../NotificationsSetting";

let latest: Settings;
function Harness({ start }: { start: Partial<Settings> }) {
  const [settings, setSettings] = useState({ ...start } as Settings);
  latest = settings;
  return <NotificationsSetting settings={settings} setSettings={setSettings} />;
}

const choice = (name: string) => screen.getByRole("switch", { name }) as HTMLButtonElement;
const on = (name: string) => choice(name).getAttribute("aria-checked") === "true";

describe("Settings, Chats and agents, Notifications", () => {
  it("offers the phone's three choices by its words", () => {
    render(<Harness start={{}} />);
    expect(screen.getByText("Notifications")).toBeTruthy();
    expect(["Your agent needs you", "Your agent replied", "Your agent is done"].map((name) => choice(name).getAttribute("role"))).toEqual(["switch", "switch", "switch"]);
  });

  it("starts with needs you on and the other two off", () => {
    render(<Harness start={{}} />);
    expect(on("Your agent needs you")).toBe(true);
    expect(on("Your agent replied")).toBe(false);
    expect(on("Your agent is done")).toBe(false);
  });

  it("writes each choice into the settings for Save, leaving the others as they were", () => {
    render(<Harness start={{}} />);
    fireEvent.click(choice("Your agent replied"));
    expect(latest.notify_agent_replied).toBe(true);
    expect(latest.notify_agent_done).toBeUndefined();
    fireEvent.click(choice("Your agent is done"));
    expect(latest.notify_agent_done).toBe(true);
    fireEvent.click(choice("Your agent needs you"));
    expect(latest.desktop_notifications).toBe(false);
    expect(on("Your agent needs you")).toBe(false);
    fireEvent.click(choice("Your agent needs you"));
    expect(latest.desktop_notifications).toBe(true);
    expect(latest.notify_agent_replied).toBe(true);
  });

  it("shows what was saved", () => {
    render(<Harness start={{ desktop_notifications: false, notify_agent_replied: true, notify_agent_done: true }} />);
    expect(on("Your agent needs you")).toBe(false);
    expect(on("Your agent replied")).toBe(true);
    expect(on("Your agent is done")).toBe(true);
  });
});
