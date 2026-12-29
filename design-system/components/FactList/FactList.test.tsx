import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Fact, FactList, IconButton } from "../..";

afterEach(cleanup);

const copy = <IconButton size="sm" icon="copy" label="Copy host" />;

describe("FactList", () => {
  it("is a list of terms, each with its value", () => {
    render(
      <FactList data-cv-facts="" className="mt-3">
        <Fact label="Vault">Acme Infrastructure</Fact>
        <Fact label="Host" mono data-cv-detail-row="">
          10.0.10.11
        </Fact>
      </FactList>,
    );
    expect(screen.getAllByRole("term").map((el) => el.textContent)).toEqual(["Vault", "Host"]);
    expect(screen.getAllByRole("definition").map((el) => el.textContent)).toEqual(["Acme Infrastructure", "10.0.10.11"]);
    const list = screen.getByText("Vault").closest("dl");
    expect(list).toHaveAttribute("data-cv-facts");
    expect(list).toHaveClass("mt-3");
    expect(screen.getByText("Host").parentElement).toHaveAttribute("data-cv-detail-row");
    expect(screen.getByText("10.0.10.11")).toHaveClass("font-mono", "allow-select");
    expect(screen.getByText("Acme Infrastructure")).not.toHaveClass("font-mono");
  });

  it.each(["beside", "above"] as const)("keeps the actions on the value's first line, %s", (layout) => {
    render(
      <FactList layout={layout}>
        <Fact label="Host" actions={copy}>
          10.0.10.11
        </Fact>
      </FactList>,
    );
    const button = screen.getByRole("button", { name: "Copy host" });
    expect(button.closest("dd")).toHaveClass("items-start");
    expect(button.parentElement).toHaveClass("h-lh", "shrink-0");
    expect(button.parentElement?.previousElementSibling).toBe(screen.getByText("10.0.10.11"));
  });

  it.each(["beside", "above"] as const)("lines up digits only where the value is a number, %s", (layout) => {
    render(
      <FactList layout={layout}>
        <Fact label="Address">10.0.10.11</Fact>
        <Fact label="Entries">{19}</Fact>
        <Fact label="Name">Rivera-Montgomery</Fact>
        <Fact label="Email">dana@acme-prod.example</Fact>
      </FactList>,
    );
    for (const number of ["10.0.10.11", "19"]) expect(screen.getByText(number)).toHaveClass("tabular-nums");
    for (const words of ["Rivera-Montgomery", "dana@acme-prod.example"]) expect(screen.getByText(words)).not.toHaveClass("tabular-nums");
  });

  it("gives all labels one column, on the values' baseline", () => {
    render(
      <FactList size="meta">
        <Fact label="Asset">web-01</Fact>
      </FactList>,
    );
    expect(screen.getByText("Asset").closest("dl")).toHaveClass("grid", "items-baseline", "text-meta");
    expect(screen.getByText("Asset").parentElement).toHaveClass("contents");
  });
});
