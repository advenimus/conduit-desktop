import type { AuthMode } from "../types/auth";

/** Whether the account state is settled enough for onboarding and What's New: signed in, or in local mode (no account). */
export function firstRunScreensApply(isAuthenticated: boolean, authMode: AuthMode | null): boolean {
  return (isAuthenticated && authMode === "authenticated") || authMode === "local";
}
