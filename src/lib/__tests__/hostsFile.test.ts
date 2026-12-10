import { describe, expect, it } from "vitest";
import { hostsFilePath } from "../hostsFile";

describe("the hosts file path", () => {
  it("is the Windows path on Windows, where there is no /etc", () => {
    expect(hostsFilePath("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("C:\\Windows\\System32\\drivers\\etc\\hosts");
  });

  it("is /etc/hosts on a Mac or Linux", () => {
    expect(hostsFilePath("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("/etc/hosts");
    expect(hostsFilePath("Mozilla/5.0 (X11; Linux x86_64)")).toBe("/etc/hosts");
  });
});
