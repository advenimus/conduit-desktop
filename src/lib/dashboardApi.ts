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
 * message. Calls about one vault's data name the vault on screen.
 */
export const dashboardApi = {
  historyStart: (request: HistoryStartRequest) =>
    vaultInvoke<HistoryStartResponse>(DASHBOARD_CHANNELS.historyStart, args(request)),
  historyEnd: (request: HistoryEndRequest) =>
    invoke<void>(DASHBOARD_CHANNELS.historyEnd, args(request)),
  historyRecent: (request: HistoryRecentRequest = {}) =>
    vaultInvoke<RecentConnection[]>(DASHBOARD_CHANNELS.historyRecent, args(request)),
  historyForEntry: (request: HistoryForEntryRequest) =>
    vaultInvoke<ConnectionHistoryEvent[]>(DASHBOARD_CHANNELS.historyForEntry, args(request)),
  historyClear: () =>
    vaultInvoke<HistoryClearResponse>(DASHBOARD_CHANNELS.historyClear, {}),
  historyInterruptOpen: () =>
    invoke<HistoryInterruptResponse>(DASHBOARD_CHANNELS.historyInterruptOpen, {}),
  passwordAges: () =>
    vaultInvoke<PasswordAgeItem[]>(DASHBOARD_CHANNELS.passwordAges, {}),
  aiActivity: (request: AiActivityRequest = {}) =>
    vaultInvoke<AiActivityResponse>(DASHBOARD_CHANNELS.aiActivity, args(request)),
  checkReachability: (request: ReachabilityRequest) =>
    vaultInvoke<ReachabilityResult>(DASHBOARD_CHANNELS.reachabilityCheck, args(request)),
};
