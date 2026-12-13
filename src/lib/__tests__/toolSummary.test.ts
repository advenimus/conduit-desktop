import { describe, expect, it } from "vitest";
import { toolSummary } from "../toolSummary";

describe("toolSummary", () => {
  it("is what the call acted on, found under the first of the keys a tool names it by", () => {
    expect(toolSummary({ command: "systemctl restart nginx", target: "web-01" })).toBe("systemctl restart nginx");
    expect(toolSummary({ path: "/etc/hosts", query: "x" })).toBe("/etc/hosts");
    expect(toolSummary({ url: "https://example.com", path: "/a" })).toBe("https://example.com");
    expect(toolSummary({ name: "Router admin" })).toBe("Router admin");
    expect(toolSummary({ target: "web-01" })).toBe("web-01");
    expect(toolSummary({ summary: "Click Save", url: "https://example.com" })).toBe("Click Save");
  });

  it("skips a key that is empty or not text, and finds nothing in an input that names nothing", () => {
    expect(toolSummary({ command: "", path: "/etc/hosts" })).toBe("/etc/hosts");
    expect(toolSummary({ command: "   ", name: "Router" })).toBe("Router");
    expect(toolSummary({ command: 7, path: ["a"], name: "Router" })).toBe("Router");
    expect(toolSummary({ entry_id: "router" })).toBeNull();
    expect(toolSummary({})).toBeNull();
    expect(toolSummary(null)).toBeNull();
    expect(toolSummary(undefined)).toBeNull();
    expect(toolSummary("systemctl")).toBeNull();
    expect(toolSummary(["a"])).toBeNull();
  });
});
