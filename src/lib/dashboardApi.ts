import { invoke } from "./electron";
import { vaultInvoke } from "./vaultInvoke";
import {
  DASHBOARD_CHANNELS,
  type AiActivityRequest,
  type AiActivityResponse,
  type ConnectionHistoryEvent,
  type HistoryClearResponse,
  type HistoryEndRequest,
  type HistoryForEntryRequest,
  type HistoryInterruptResponse,
  type HistoryRecentRequest,
  type HistoryStartRequest,
  type HistoryStartResponse,
  type PasswordAgeItem,
  type ReachabilityRequest,
  type ReachabilityResult,
  type RecentConnection,
} from "../types/dashboard";

const args = (request: object): Record<string, unknown> => ({ ...request });

/**
 * Renderer side of the dashboard IPC (docs/DASHBOARD.md, IPC contracts). Every call rejects with the main process's
 * message. Calls about one vault's data name the vault given, else the vault on screen.
 */
export const dashboardApi = {
  historyStart: (request: HistoryStartRequest, vaultId?: string) =>
    vaultInvoke<HistoryStartResponse>(DASHBOARD_CHANNELS.historyStart, args(request), vaultId),
  historyEnd: (request: HistoryEndRequest) =>
    invoke<void>(DASHBOARD_CHANNELS.historyEnd, args(request)),
  historyRecent: (request: HistoryRecentRequest = {}, vaultId?: string) =>
    vaultInvoke<RecentConnection[]>(DASHBOARD_CHANNELS.historyRecent, args(request), vaultId),
  historyForEntry: (request: HistoryForEntryRequest) =>
    vaultInvoke<ConnectionHistoryEvent[]>(DASHBOARD_CHANNELS.historyForEntry, args(request)),
  historyClear: (vaultId?: string) =>
    vaultInvoke<HistoryClearResponse>(DASHBOARD_CHANNELS.historyClear, {}, vaultId),
  historyInterruptOpen: () =>
    invoke<HistoryInterruptResponse>(DASHBOARD_CHANNELS.historyInterruptOpen, {}),
  passwordAges: (vaultId?: string) =>
    vaultInvoke<PasswordAgeItem[]>(DASHBOARD_CHANNELS.passwordAges, {}, vaultId),
  aiActivity: (request: AiActivityRequest = {}, vaultId?: string) =>
    vaultInvoke<AiActivityResponse>(DASHBOARD_CHANNELS.aiActivity, args(request), vaultId),
  checkReachability: (request: ReachabilityRequest) =>
    vaultInvoke<ReachabilityResult>(DASHBOARD_CHANNELS.reachabilityCheck, args(request)),
};
