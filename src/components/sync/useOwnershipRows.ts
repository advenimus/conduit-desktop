import { useEffect, useState } from "react";
import { syncApi } from "../../lib/sync-api";
import { useVaultStore } from "../../stores/vaultStore";
import type { VaultOwnershipRow } from "../../types/sync";

const OWNERSHIP_EVENT = "vault:session-ownership";

/**
 * The ownership answer of every open personal vault, read again when a vault opens or closes, when
 * an owner answer changes, and when the window comes to front.
 */
export function useOwnershipRows(): readonly VaultOwnershipRow[] {
  const [rows, setRows] = useState<readonly VaultOwnershipRow[]>([]);
  const openKey = useVaultStore((s) => s.openVaults.map((v) => `${v.id}:${v.unlocked ? 1 : 0}`).join(","));

  useEffect(() => {
    let current = true;
    const read = () => {
      syncApi.ownershipList().then(
        (list) => {
          if (current) setRows(Array.isArray(list) ? list : []);
        },
        () => {
          if (current) setRows([]);
        },
      );
    };
    read();
    const off = window.electron.on(OWNERSHIP_EVENT, read);
    window.addEventListener("focus", read);
    return () => {
      current = false;
      off();
      window.removeEventListener("focus", read);
    };
  }, [openKey]);

  return rows;
}
