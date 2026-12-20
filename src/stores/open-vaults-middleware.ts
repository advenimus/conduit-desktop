/**
 * Keeps the vault store's single-vault fields derived from its open-vault list on every write,
 * including setState calls that still write the single-vault fields themselves.
 */

import type { StateCreator } from "zustand";
import {
  applySingleVaultWrite,
  hasSingleVaultWrite,
  singleVaultFields,
  type OpenVaultsShape,
  type SingleVaultFields,
} from "./open-vault-list";

type Derived = OpenVaultsShape & SingleVaultFields;

function reconcile<T extends Derived>(state: T, partial: Partial<T>): Partial<T> {
  let shape: OpenVaultsShape;
  if ("openVaults" in partial || "activeVaultId" in partial) {
    shape = {
      openVaults: partial.openVaults ?? state.openVaults,
      activeVaultId: "activeVaultId" in partial ? partial.activeVaultId ?? null : state.activeVaultId,
    };
  } else if (hasSingleVaultWrite(partial)) {
    shape = applySingleVaultWrite(state, partial);
  } else {
    return partial;
  }
  return { ...partial, openVaults: shape.openVaults, activeVaultId: shape.activeVaultId, ...singleVaultFields(shape) };
}

export function derivingSingleVaultFields<T extends Derived>(config: StateCreator<T>): StateCreator<T> {
  return (set, get, api) => {
    const write = (partial: T | Partial<T> | ((state: T) => T | Partial<T>), replace?: boolean) =>
      (set as (p: (state: T) => T | Partial<T>, r?: boolean) => void)(
        (state) => reconcile(state, typeof partial === "function" ? partial(state) : partial),
        replace,
      );
    api.setState = write as typeof api.setState;
    return config(write as typeof set, get, api);
  };
}
