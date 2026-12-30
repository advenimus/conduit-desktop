/**
 * An entry's current one-time password, read from the main process: the window never holds the
 * seed. The countdown runs here and a new code is asked for when it reaches zero.
 */

import { useEffect, useState } from "react";
import { vaultInvoke } from "./vaultInvoke";
import type { TotpResult } from "./totp";

const TICK_MS = 1000;

export function readEntryTotp(entryId: string, vaultId?: string | null): Promise<TotpResult | null> {
  return vaultInvoke<TotpResult | null>("entry_totp_code", { id: entryId }, vaultId);
}

export function useEntryTotp(entryId: string | null, vaultId?: string | null): TotpResult | null {
  // The code is held with the entry it was read for, so a render for another entry never shows it.
  const [shown, setShown] = useState<{ entryId: string; result: TotpResult } | null>(null);

  useEffect(() => {
    setShown(null);
    if (!entryId) return;
    let cancelled = false;
    let current: { result: TotpResult; at: number } | null = null;
    let asking = false;

    const ask = async () => {
      asking = true;
      try {
        const result = await readEntryTotp(entryId, vaultId);
        if (cancelled) return;
        current = result ? { result, at: Date.now() } : null;
        setShown(result ? { entryId, result } : null);
      } catch {
        if (!cancelled) setShown(null);
      } finally {
        asking = false;
      }
    };

    const tick = () => {
      if (!current || asking) return;
      const left = current.result.remainingSeconds - Math.floor((Date.now() - current.at) / 1000);
      if (left <= 0) void ask();
      else setShown({ entryId, result: { ...current.result, remainingSeconds: left } });
    };

    void ask();
    const timer = setInterval(tick, TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [entryId, vaultId]);

  return shown !== null && shown.entryId === entryId ? shown.result : null;
}
