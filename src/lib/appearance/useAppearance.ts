/**
 * Appearance runtime (spec 6.2). boot-inline.js paints the first frame; this hook keeps <html>, the
 * localStorage mirror, the icon pack and Electron's native theme in sync afterwards.
 */
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { migrateAppearanceStorage } from "./migrate";
import {
  isThemePreference,
  readStoredAppearance,
  resolveMode,
  safeLocalStorage,
  systemPrefersDark,
  writeStoredAppearance,
  type AppearanceState,
  type ThemePreference,
} from "./dom";
import { isIconPackId, setIconPack, useIconPackStore, type IconPackId } from "@conduit/design-system/icons";
import { loadBuiltInTerminalFont } from "../terminalFont";
import { applyAppearanceAttributes, isSchemeId, type ResolvedMode, type SchemeId } from "@conduit/design-system";

export const APPEARANCE_APPLIED_EVENT = "conduit:appearance-applied";
export const THEME_CHANGE_EVENT = "conduit:theme-change";
export const RESOLVED_THEME_EVENT = "conduit:resolved-theme-change";

export interface AppearanceAppliedDetail {
  scheme: SchemeId;
  mode: ResolvedMode;
  iconPack: IconPackId;
}

/** Detail of conduit:theme-change; every key is optional and unknown values are ignored. */
export interface ThemeChangeDetail {
  theme?: string;
  colorScheme?: string;
  iconPack?: string;
}

export type { AppearanceState, ThemePreference, ResolvedMode };

function merge(prev: AppearanceState, next: Partial<Record<keyof AppearanceState, unknown>>): AppearanceState {
  const merged: AppearanceState = {
    theme: isThemePreference(next.theme) ? next.theme : prev.theme,
    scheme: isSchemeId(next.scheme) ? next.scheme : prev.scheme,
    iconPack: isIconPackId(next.iconPack) ? next.iconPack : prev.iconPack,
  };
  const same = (Object.keys(merged) as Array<keyof AppearanceState>).every((key) => merged[key] === prev[key]);
  return same ? prev : merged;
}

function initialAppearance(): AppearanceState {
  const storage = safeLocalStorage();
  migrateAppearanceStorage(storage);
  return readStoredAppearance(storage);
}

export function useAppearance() {
  const [appearance, setAppearance] = useState<AppearanceState>(initialAppearance);
  const [prefersDark, setPrefersDark] = useState<boolean>(systemPrefersDark);
  const mode = resolveMode(appearance.theme, prefersDark);
  const { theme, scheme, iconPack } = appearance;

  useLayoutEffect(() => {
    applyAppearanceAttributes(document.documentElement, { mode, scheme });
    writeStoredAppearance({ theme, scheme, iconPack });
    if (useIconPackStore.getState().requested !== iconPack) void setIconPack(iconPack);
    document.dispatchEvent(new CustomEvent(RESOLVED_THEME_EVENT, { detail: mode }));
    const detail: AppearanceAppliedDetail = { scheme, mode, iconPack };
    document.dispatchEvent(new CustomEvent(APPEARANCE_APPLIED_EVENT, { detail }));
  }, [theme, mode, scheme, iconPack]);

  // Before the first terminal opens, so it does not start in one font and change to another.
  useEffect(() => {
    void loadBuiltInTerminalFont();
  }, []);

  useEffect(() => {
    window.electron?.send?.("set-native-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (theme !== "system") return;
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia("(prefers-color-scheme: dark)");
    } catch (error) {
      console.warn("[appearance] Cannot follow the system theme", error);
      return;
    }
    const handler = () => setPrefersDark(mq.matches);
    handler();
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [theme]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ThemeChangeDetail | null>).detail;
      if (!detail || typeof detail !== "object") return;
      setAppearance((prev) => merge(prev, { theme: detail.theme, scheme: detail.colorScheme, iconPack: detail.iconPack }));
    };
    document.addEventListener(THEME_CHANGE_EVENT, handler);
    return () => document.removeEventListener(THEME_CHANGE_EVENT, handler);
  }, []);

  // The settings file wins; it differs from localStorage only after the storage was cleared.
  useEffect(() => {
    const invoke = window.electron?.invoke;
    if (typeof invoke !== "function") return;
    let cancelled = false;
    invoke("settings_get", undefined)
      .then((settings) => {
        if (cancelled || !settings || typeof settings !== "object") return;
        const s = settings as Record<string, unknown>;
        setAppearance((prev) => merge(prev, { theme: s.theme, scheme: s.color_scheme, iconPack: s.icon_pack }));
      })
      .catch((error: unknown) => console.warn("[appearance] Could not read the saved appearance settings", error));
    return () => {
      cancelled = true;
    };
  }, []);

  const setTheme = useCallback((value: ThemePreference) => setAppearance((prev) => merge(prev, { theme: value })), []);
  const setColorScheme = useCallback((value: SchemeId) => setAppearance((prev) => merge(prev, { scheme: value })), []);
  const setAppearanceIconPack = useCallback((value: IconPackId) => setAppearance((prev) => merge(prev, { iconPack: value })), []);

  return {
    ...appearance,
    mode,
    setTheme,
    setColorScheme,
    setIconPack: setAppearanceIconPack,
  };
}
