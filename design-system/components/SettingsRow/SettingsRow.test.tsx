import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Button, Select, SettingsRow, Switch } from "../..";

afterEach(cleanup);

describe("SettingsRow", () => {
  it("SettingsRow with a toggle keeps the label and the switch as a direct child of the toggle row", () => {
    const onChange = vi.fn();
    render(
      <SettingsRow title="Local Backup" description="Keep copies on this device" toggle={<Switch checked={false} onChange={onChange} data-cv-toggle="local" />} />,
    );
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "Local Backup") as HTMLLabelElement;
    expect(label).toBeTruthy();
    const row = label.closest(".justify-between") as HTMLElement;
    expect(row).toHaveAttribute("data-cv-toggle-row");
    const toggle = row.querySelector(":scope > button");
    expect(toggle).toHaveAttribute("data-cv-toggle", "local");
    expect(toggle).toHaveAttribute("role", "switch");
    fireEvent.click(label);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("SettingsRow badge sits right after the title, outside its label, and keeps the switch a direct child", () => {
    render(
      <SettingsRow
        title="Cloud Backup"
        badge={<span data-testid="badge">Pro and Team</span>}
        toggle={<Switch checked={false} onChange={() => {}} data-cv-toggle="cloud" />}
      />,
    );
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "Cloud Backup") as HTMLLabelElement;
    expect(label).toBeTruthy();
    const badge = screen.getByTestId("badge");
    expect(label.contains(badge)).toBe(false);
    expect(label.nextElementSibling).toBe(badge);
    const row = label.closest("[data-cv-toggle-row]") as HTMLElement;
    expect(row.querySelector(":scope > button")).toHaveAttribute("data-cv-toggle", "cloud");
  });

  it("SettingsRow badge also follows a plain title", () => {
    render(<SettingsRow title="Idle lock" badge={<span data-testid="aside">Pro</span>} />);
    expect(screen.getByText("Idle lock").nextElementSibling).toBe(screen.getByTestId("aside"));
  });

  it("SettingsRow control sits on the right of the title line; htmlFor makes the title its label", () => {
    render(
      <SettingsRow
        title="Default shell"
        description="For new local terminals."
        htmlFor="shell"
        control={
          <Select id="shell" width="md" value="zsh" onChange={() => {}}>
            <option value="zsh">Zsh</option>
          </Select>
        }
      />,
    );
    const select = screen.getByRole("combobox", { name: "Default shell" });
    const line = screen.getByText("Default shell").closest(".justify-between") as HTMLElement;
    expect(line).not.toHaveAttribute("data-cv-toggle-row");
    expect(line.lastElementChild?.contains(select)).toBe(true);
    expect(line.lastElementChild?.contains(screen.getByText("Default shell"))).toBe(false);
    expect(line.contains(screen.getByText("For new local terminals."))).toBe(true);
  });

  it("SettingsRow control with buttons keeps a plain title, so a title click presses nothing", () => {
    const onClick = vi.fn();
    render(<SettingsRow title="Updates" control={<Button size="sm" onClick={onClick}>Check now</Button>} />);
    expect(screen.getByText("Updates").tagName).toBe("DIV");
    fireEvent.click(screen.getByText("Updates"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("SettingsRow children sit in the control column, or across the row when wide", () => {
    const view = render(
      <SettingsRow title="Font size" control={<span>14px</span>}>
        <span>slider</span>
      </SettingsRow>,
    );
    expect(screen.getByText("slider").parentElement!.className).toContain("max-w-105");
    view.rerender(
      <SettingsRow title="Font size" control={<span>14px</span>} wide>
        <span>slider</span>
      </SettingsRow>,
    );
    expect(screen.getByText("slider").parentElement!.className).not.toContain("max-w");
  });

  it("SettingsRow keeps most of the row for the hint: a wide control wraps instead", () => {
    const control = <Button size="sm">Delete all copies now</Button>;
    const box = () => screen.getByRole("button").parentElement!;
    const view = render(<SettingsRow title="Saved copies" description="Kept for 30 days." control={control} />);
    expect(box()).toHaveClass("max-w-[max(13rem,40%)]", "min-w-min", "flex-wrap");
    view.rerender(<SettingsRow title="Saved copies" control={control} />);
    expect(box()).toHaveClass("max-w-3/4");
  });

  it("SettingsRow breaks a word that is longer than the row, in the title and in the hint", () => {
    const name = "acme".repeat(20);
    render(<SettingsRow title={`Open ${name}`} description={`Now ${name}`} />);
    for (const words of [`Open ${name}`, `Now ${name}`]) expect(screen.getByText(words)).toHaveClass("min-w-0", "wrap-break-word");
  });

  it("SettingsRow without a toggle shows the title, the description and the control", () => {
    render(
      <SettingsRow title="Idle lock" description="Lock after a while">
        <span>control</span>
      </SettingsRow>,
    );
    expect(screen.getByText("Idle lock").className).toContain("font-medium");
    expect(screen.getByText("Lock after a while").className).toContain("text-ink-muted");
    expect(screen.getByText("control")).toBeInTheDocument();
  });
});
