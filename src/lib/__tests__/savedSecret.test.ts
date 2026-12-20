import { describe, expect, it } from "vitest";
import { changedEditorFields } from "../../components/entries/entry-update-diff";
import { clearSecret, hasSecret, NO_SECRET, savedSecret, secretUpdate, typeSecret, undoClear } from "../savedSecret";

describe("a saved secret in an editor", () => {
  it("keeps the saved value when the user types nothing", () => {
    const d = savedSecret(true);
    expect(secretUpdate(d)).toBeUndefined();
    expect(hasSecret(d)).toBe(true);
  });

  it("replaces it with what the user types", () => {
    expect(secretUpdate(typeSecret(savedSecret(true), "new-pw"))).toBe("new-pw");
  });

  it("goes back to keeping it when the typed text is erased", () => {
    expect(secretUpdate(typeSecret(typeSecret(savedSecret(true), "x"), ""))).toBeUndefined();
  });

  it("clears it on request, and Undo keeps it again", () => {
    const cleared = clearSecret(savedSecret(true));
    expect(secretUpdate(cleared)).toBeNull();
    expect(hasSecret(cleared)).toBe(false);
    expect(secretUpdate(undoClear(cleared))).toBeUndefined();
  });

  it("typing after a clear sets the typed value", () => {
    expect(secretUpdate(typeSecret(clearSecret(savedSecret(true)), "again"))).toBe("again");
  });

  it("with nothing saved, sends nothing until the user types", () => {
    expect(secretUpdate(NO_SECRET)).toBeNull();
    expect(hasSecret(NO_SECRET)).toBe(false);
    expect(secretUpdate(typeSecret(NO_SECRET, "first"))).toBe("first");
  });

  it("makes an editor save send only a replaced or cleared secret", () => {
    const loaded = { name: "a", password: secretUpdate(savedSecret(true)), private_key: secretUpdate(savedSecret(true)) };
    const kept = { ...loaded, name: "b" };
    const changed = { ...loaded, password: secretUpdate(typeSecret(savedSecret(true), "n")), private_key: secretUpdate(clearSecret(savedSecret(true))) };
    expect(changedEditorFields(loaded, kept)).toEqual({ name: "b" });
    expect(changedEditorFields(loaded, changed)).toEqual({ password: "n", private_key: null });
  });
});
