import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { SettingsRow } from "@conduit/design-system";
import { SettingsEmpty, SettingsSection, SettingsSheet } from "../SettingsSection";

const sheetOf = (el: HTMLElement) => el.closest("[data-tray-sheet]");

describe("SettingsSection", () => {
  it("is a tray card named by its title: the words in the tray, the rows on the sheet", () => {
    render(
      <SettingsSection data-cv-phones="" title="Paired phones" description="They can answer your agent." actions={<button type="button">Pair</button>}>
        <SettingsRow title="Alex's iPhone" />
      </SettingsSection>,
    );
    const section = screen.getByRole("region", { name: "Paired phones" });
    expect(section).toHaveAttribute("data-cv-phones");
    expect(within(section).getByRole("heading", { level: 3, name: "Paired phones" })).toBeInTheDocument();
    expect(sheetOf(screen.getByText("They can answer your agent."))).toBeNull();
    expect(sheetOf(screen.getByRole("button", { name: "Pair" }))).toBeNull();
    expect(sheetOf(screen.getByText("Alex's iPhone"))).not.toBeNull();
  });

  it("keeps words off the sheet's edges, while rows bring their own space above and below", () => {
    render(
      <>
        <SettingsSection title="Rows">
          <SettingsEmpty title="Nothing here yet" />
        </SettingsSection>
        <SettingsSection title="Words" content="text">
          <p>Read them out over the phone.</p>
        </SettingsSection>
      </>,
    );
    expect(sheetOf(screen.getByText("Nothing here yet"))!.firstElementChild).toHaveClass("px-3");
    expect(sheetOf(screen.getByText("Read them out over the phone."))!.firstElementChild).toHaveClass("p-3");
  });
});

describe("SettingsSheet", () => {
  it("is the sheet alone, for rows without a title of their own", () => {
    render(
      <SettingsSheet>
        <SettingsRow title="Resolution" />
      </SettingsSheet>,
    );
    expect(sheetOf(screen.getByText("Resolution"))).not.toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
  });
});
