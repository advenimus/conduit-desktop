import { describe, expect, it } from "vitest";
import { countUnencryptedSecrets } from "../unencrypted";

describe("unencrypted secrets in notes the window shows", () => {
  it("counts ones being typed and tokens for ones the main process keeps", () => {
    expect(countUnencryptedSecrets("a !!x!! b [SECRET_1] c [SECRET_2]")).toBe(3);
  });

  it("counts none in plain text or no text", () => {
    expect(countUnencryptedSecrets("plain [SECRET] text")).toBe(0);
    expect(countUnencryptedSecrets(null)).toBe(0);
  });
});
