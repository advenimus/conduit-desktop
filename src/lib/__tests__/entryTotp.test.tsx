import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";
import { useEntryTotp } from "../entryTotp";
import type { TotpResult } from "../totp";

const codes: Record<string, TotpResult> = {
  a: { code: "111111", remainingSeconds: 20, period: 30 } as TotpResult,
  b: { code: "222222", remainingSeconds: 20, period: 30 } as TotpResult,
};

vi.mock("../vaultInvoke", () => ({
  vaultInvoke: vi.fn((_channel: string, args: { id: string }) => new Promise((resolve) => setTimeout(() => resolve(codes[args.id] ?? null), 5))),
}));

afterEach(cleanup);

describe("useEntryTotp", () => {
  it("never returns one entry's code while asked for another's", async () => {
    const seen: Array<{ asked: string | null; code: string | null }> = [];
    function Probe({ entryId }: { entryId: string | null }) {
      const totp = useEntryTotp(entryId, "v1");
      seen.push({ asked: entryId, code: totp?.code ?? null });
      return <span data-testid="code">{totp?.code ?? ""}</span>;
    }

    const { rerender, getByTestId } = render(<Probe entryId="a" />);
    await waitFor(() => expect(getByTestId("code").textContent).toBe("111111"));

    rerender(<Probe entryId="b" />);
    rerender(<Probe entryId={null} />);
    rerender(<Probe entryId="b" />);
    await waitFor(() => expect(getByTestId("code").textContent).toBe("222222"));

    const wrong = seen.filter((s) => s.code !== null && s.code !== codes[s.asked ?? ""]?.code);
    expect(wrong).toEqual([]);
  });
});
