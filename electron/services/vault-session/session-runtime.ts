/**
 * The running session of one open personal vault (spec 6.2, 6.4, 6.6-6.11): owns the lease
 * tracker, heartbeat, Realtime, stale wait, claims evaluation and displacement, implements the
 * engine's SessionSignals bridge (never calling the engine synchronously), keeps the offline
 * badge and local.json lastLimit, and runs the release points: lock and quit (final cycle with
 * a 3 s cap, presence session_open = 0 with a publish, vault_session_release with the marker
 * and pending flag), sign-out, and the reconnect conflict (the heartbeat follows suspend and
 * resume itself). Private vaults run the same without replica and engine (lease and presence
 * of the lease only).
 * Parts: session-runtime-parts.ts (pure helpers), session-runtime-close.ts (release points),
 * session-runtime-links.ts (heartbeat, Realtime, stale wait), session-runtime-claims.ts (6.7).
 */

import type { ReplicaPort } from '../sync/replica.js';
import type { FinalKind, SyncEngine } from '../sync/sync-engine.js';
import type { SessionSignals, TimerHandle } from '../sync/host.js';
import type { AppDot } from '../sync/types.js';
import { Displacement } from './displacement.js';
import type { EffectiveLimit } from './effective-limit.js';
import type { HeartbeatLoop } from './heartbeat.js';
import type { LeaseTracker } from './lease.js';
import type { SessionRealtime } from './realtime.js';
import {
  QUIT_RELEASE_TIMEOUT_MS,
  RPC_TIMEOUT_MS,
  type AcquireResult,
  type DenialCause,
  type Ownership,
  type ReleaseOwnershipResult,
  type SessionClientPort,
  type SessionIds,
} from './session-client.js';
import type { StaleWait } from './stale-wait.js';
import { NO_DISPLACED_DETAIL, type DisplacedDetail, type DisplacementReason, type Holder, type SessionConfig, type SessionHost } from './host.js';
import { ClaimsWatch, writeOwnerClaim, writeOwnerTag, writeReleasedTag } from './session-runtime-claims.js';
import { ownerHint } from './owner-tag.js';
import { closeWorkingCopy, releaseLateGrant, releaseLease, runFinalCycle, stopRunning, teardown, type CloseParts } from './session-runtime-close.js';
import { startServerLinks, startStaleWait } from './session-runtime-links.js';
import {
  P,
  acquireArgsFor,
  clearOwnerCheck,
  factsFromHint,
  guarded,
  readOr,
  recordLastLimit,
  recordOwnerCheck,
  runtimeEffectiveLimit,
  uncoveredSideFilesFlag,
  type FileFacts,
} from './session-runtime-parts.js';

export { SERVER_SIDE_FILES_WINDOW_MS } from './session-runtime-parts.js';

export interface RuntimeDeps {
  readonly host: SessionHost;
  readonly config: SessionConfig;
  readonly lineageId: string;
  readonly shared: boolean;
  readonly fileName: string | null;
  readonly client: SessionClientPort;
  readonly lease: LeaseTracker;
  /** null for private vaults. */
  readonly replica: ReplicaPort | null;
  /** Dev owner tag bypass: the owner tag and the owner check are never written. */
  readonly ignoreOwnerTag?: boolean;
}

export interface ReleaseOutcome {
  /** The final cycle published (or S already covered W). */
  readonly published: boolean;
  readonly pendingPublish: boolean;
  /** vault_session_release got an answer (false offline or signed out). */
  readonly released: boolean;
}

export type ConflictChoice = 'use-here' | 'lock-here';

/** What Sync settings and the banners show (plan enforcement 4.7); `confirmed` false means unknown. */
export interface OwnershipView {
  readonly confirmed: boolean;
  readonly ownership: Ownership | null;
  readonly deviceCap: number | null;
}

export class PersonalVaultRuntime {
  private engine: SyncEngine | null = null;
  private heartbeat: HeartbeatLoop | null = null;
  private realtime: SessionRealtime | null = null;
  private staleWait: StaleWait | null = null;
  private readonly displacement: Displacement;
  private readonly ids: SessionIds;
  private closing = false;
  private closed: Promise<ReleaseOutcome> | null = null;
  private sideFilesPresent = false;
  /** The server side-file flag as of the last session rows (a cycle runs when it clears). */
  private serverFlagSeen = false;
  private conflictHolders: readonly Holder[] = [];
  private readonly claims: ClaimsWatch;
  private beatTimer: TimerHandle | null = null;
  /** The ownership last reported to the renderer (JSON), so only changes are sent. */
  private reportedOwnership = 'null';
  private signOutRelease: Promise<void> | null = null;
  /** The pending flag the lock, quit or displacement release decided; W may be closed after it. */
  private finalPending: boolean | null = null;

  constructor(private readonly deps: RuntimeDeps) {
    this.ids = { vaultKey: deps.lineageId, deviceId: deps.config.deviceUuid };
    this.claims = new ClaimsWatch({
      host: deps.host,
      shared: deps.shared,
      ownDeviceUuid: deps.config.deviceUuid,
      lease: deps.lease,
      effectiveLimit: () => this.effectiveLimit().limit,
      inactive: () => this.inactive(),
      displace: (by) => void this.displace('owner_claim', by),
      current: () => deps.replica?.state() ?? null,
      inLane: (fn) => (this.engine === null ? Promise.resolve().then(fn) : this.engine.exclusive(fn)),
      askServer: () => this.heartbeat?.beatNow() ?? Promise.resolve(null),
    });
    this.displacement = new Displacement({
      lineageId: deps.lineageId,
      fileName: deps.fileName,
      host: deps.host,
      finalSync: deps.shared ? () => runFinalCycle(this.parts(), 'displaced') : null,
      release: async (pending) => {
        this.finalPending = pending;
        await releaseLease(this.parts(), pending, RPC_TIMEOUT_MS);
      },
      teardown: () => this.teardownAll(),
      deviceCap: () => deps.lease.deviceCap(),
    });
  }

  /** The bridge handed to assembleSyncEngine (valid before attachEngine). */
  signals(): SessionSignals {
    return {
      softLocked: () => this.displacement.softLocked(),
      serverSideFilesFlagRecent: (nowMs) => this.serverSideFilesFlag(nowMs),
      sessions: () => this.deps.lease.sessions(),
      sessionOpen: () => !this.closing,
      afterMerge: () => this.claims.schedule(),
      published: (marker) => this.onPublished(marker),
      sharedRead: (state) => guarded(this.deps.host.logger, 'stale wait read', () => this.staleWait?.onSharedRead(state)),
      sideFilesChanged: (present) => {
        this.sideFilesPresent = present;
        this.beatSoon();
      },
    };
  }

  /** Shared vaults: the engine built from signals(); its parts().status carries the badge and waiting state. */
  attachEngine(engine: SyncEngine): void {
    this.engine = engine;
  }

  /**
   * Starts heartbeat (signed in) or the 60 s acquire retry (unconfirmed), Realtime, and the
   * stale wait for markers uncovered by the first read. `acquire` is openPersonalVault's result
   * (null when signed out or skipped).
   */
  start(acquire: AcquireResult | null): void {
    const { host, lease, replica } = this.deps;
    if (acquire !== null) lease.onAcquire(acquire, host.clock.now());
    if (acquire?.kind === 'granted') {
      recordLastLimit(replica, host, acquire.limit);
      if (this.deps.ignoreOwnerTag !== true) recordOwnerCheck(replica, host, acquire.ownership, this.hint());
      this.reportedOwnership = JSON.stringify(acquire.ownership);
    }
    this.serverFlagSeen = this.serverSideFilesFlag(host.clock.now());
    const signedIn = host.account.userId() !== null;
    if (signedIn) this.linkServer();
    this.updateBadge();
    const engine = this.engine;
    if (this.deps.shared && engine !== null && replica !== null) {
      const limit = (): number => this.effectiveLimit().limit;
      this.staleWait = startStaleWait({ host, ids: this.ids, client: this.deps.client, engine, replica, acquire, signedIn, limit });
    }
    this.claims.arm();
    host.logger.info(`${P} runtime started`, { shared: this.deps.shared, signedIn, lease: lease.state().kind });
  }

  effectiveLimit(): EffectiveLimit {
    return runtimeEffectiveLimit(this.deps.host, this.deps.lease, this.deps.replica);
  }

  /** 6.4 lockVaultFromMain: final cycle (3 s cap) with session_open = 0, release, stop, close W. */
  lock(): Promise<ReleaseOutcome> {
    return this.close('lock', RPC_TIMEOUT_MS);
  }

  /** 6.4 before-quit: the same bounded flush and release (QUIT_RELEASE_TIMEOUT_MS on the RPC). */
  quit(): Promise<ReleaseOutcome> {
    return this.close('quit', QUIT_RELEASE_TIMEOUT_MS);
  }

  /**
   * 6.8 reconnect conflict answer: 'use-here' acquires with takeover; 'lock-here' displaces now.
   * Ignored while closing or locked (after a soft lock, [Use here instead] is a fresh open).
   */
  async answerConflict(choice: ConflictChoice): Promise<void> {
    if (this.inactive()) {
      this.deps.host.logger.info(`${P} conflict answer ignored: the vault is closing or locked`, { choice });
      return;
    }
    if (choice === 'lock-here') {
      await this.displace('yielded', this.conflictHolders[0]?.deviceName ?? null);
      return;
    }
    const { client, lease, host } = this.deps;
    // The user answered: the server's answer decides, so the unanswered timeout must not fire while it is asked.
    this.displacement.cancelReconnectTimer();
    // [Use here instead] is a user choice, so it claims an unowned vault.
    const args = acquireArgsFor(host, { ...this.ids, sessionNonce: this.deps.config.sessionNonce, facts: this.facts(), takeover: true, claim: true });
    const result = await client.acquire(args);
    if (this.inactive() || this.signOutRelease !== null) return this.takeoverAnsweredTooLate(result);
    lease.onAcquire(result, host.clock.now());
    this.updateBadge();
    if (result.kind === 'unconfirmed') return this.takeoverNotGranted(result.kind, result.reason);
    if (result.kind === 'denied') return this.takeoverNotGranted(result.kind, result.cause);
    if (result.kind === 'not-owner') return this.displace('not_owner', null, { minVersion: null, released: result.released });
    if (result.kind === 'update-required') return this.displace('update_required', null, { minVersion: result.minVersion, released: false });
    this.endConflict();
    recordLastLimit(this.deps.replica, host, result.limit);
    await writeOwnerClaim(host, this.deps.replica, this.engine, this.effectiveLimit().limit);
    await this.onOwnership(result.ownership);
    void this.heartbeat?.beatNow();
  }

  /** Displacement from any source (heartbeat, Realtime, claims, conflict timeout). */
  async displace(reason: DisplacementReason, byDeviceName: string | null, detail: DisplacedDetail = NO_DISPLACED_DETAIL): Promise<void> {
    this.closing = true;
    this.cancelTimers();
    if (reason === 'not_owner') clearOwnerCheck(this.deps.replica, this.deps.host);
    await this.displacement.displace(reason, byDeviceName, detail);
  }

  /** The last confirmed ownership answer and device cap of this vault. */
  ownershipView(): OwnershipView {
    const { lease, host } = this.deps;
    return { confirmed: lease.isConfirmed(host.clock.now()), ownership: lease.ownership(), deviceCap: lease.deviceCap() };
  }

  /**
   * Sync settings [Release this vault...] (plan enforcement 4.7): vault_owner_release, then only
   * on `released: true` the {"a": null} tag and a cleared ownerCheck.
   */
  async releaseOwnership(): Promise<ReleaseOwnershipResult> {
    const { client, host, lease, replica } = this.deps;
    const result = await client.releaseOwnership(this.deps.lineageId);
    host.logger.info(`${P} release of ownership answered`, { released: result.released, reason: result.released ? null : result.reason });
    if (!result.released) return result;
    lease.ownershipReleased();
    clearOwnerCheck(replica, host);
    if (this.deps.ignoreOwnerTag !== true) await writeReleasedTag(host, replica, this.engine);
    this.reportOwnership(lease.ownership());
    return result;
  }

  /** 6.11 [Open now]. */
  openNow(): void {
    guarded(this.deps.host.logger, 'open now', () => this.staleWait?.openNow());
  }

  /** 6.11 [Stop waiting for X]. */
  async stopWaiting(deviceId: string): Promise<void> {
    await this.staleWait?.stopWaiting(deviceId);
  }

  /**
   * Signed out mid-session: release the lease (bounded), switch to claims (limit 1). The release
   * runs once: the explicit sign-out calls this while the session can still reach the server,
   * and the auth-state hook calls it again once the account is gone (which refreshes the badge).
   */
  async signedOut(): Promise<void> {
    this.signOutRelease ??= this.releaseForSignOut();
    await this.signOutRelease;
    this.updateBadge();
  }

  isSoftLocked(): boolean {
    return this.displacement.softLocked();
  }

  private async releaseForSignOut(): Promise<void> {
    const pending = this.pendingPublish();
    // Stopped before the release: a beat answered 'released' mid-release would acquire a lease nobody frees.
    guarded(this.deps.host.logger, 'heartbeat stop', () => this.heartbeat?.stop());
    guarded(this.deps.host.logger, 'realtime stop', () => this.realtime?.stop());
    this.displacement.cancelReconnectTimer();
    await releaseLease(this.parts(), pending, RPC_TIMEOUT_MS);
    this.deps.lease.signedOut();
    this.deps.host.logger.info(`${P} signed out: the lease was released; owner claims apply`);
  }

  // ---------- start ----------

  private linkServer(): void {
    const { host, config, client, lease } = this.deps;
    const links = startServerLinks({
      host,
      config,
      ids: this.ids,
      client,
      lease,
      facts: () => this.facts(),
      sideFilesPresent: () => this.sideFilesPresent,
      pendingPublish: () => this.pendingPublish(),
      events: {
        displaced: (reason, by, detail) => void this.displace(reason, by, detail),
        reconnectConflict: (holders, cause, deviceCap) => this.onReconnectConflict(holders, cause ?? 'vault_limit', deviceCap ?? null),
        ownershipConfirmed: (ownership) => void this.onOwnership(ownership),
        leaseChanged: () => this.onLeaseChanged(),
        limitChanged: () => this.claims.schedule(),
        limitConfirmed: (limit) => {
          recordLastLimit(this.deps.replica, host, limit);
          this.onSessionsRefreshed();
        },
      },
      onDisplaced: (reason, by) => void this.displace(reason, by),
    });
    this.heartbeat = links.heartbeat;
    this.realtime = links.realtime;
  }

  // ---------- events ----------

  private onReconnectConflict(holders: readonly Holder[], cause: DenialCause, deviceCap: number | null): void {
    if (this.inactive()) return this.deps.host.logger.debug(`${P} reconnect conflict ignored: the vault is closing or locked`);
    this.conflictHolders = holders;
    const answerByMs = this.displacement.armReconnectTimer(holders[0]?.deviceName ?? null);
    guarded(this.deps.host.logger, 'conflict event', () =>
      this.deps.host.sessionEvents.emit('vault:session-conflict', { lineageId: this.deps.lineageId, holders, answerByMs, cause, deviceCap }),
    );
  }

  /** Every confirmed answer: ownerCheck (3.3) and, for the owner, the tag (3.2). */
  private async onOwnership(ownership: Ownership | null): Promise<void> {
    if (!this.deps.shared || this.inactive()) return;
    const ignoreOwnerTag = this.deps.ignoreOwnerTag === true;
    if (!ignoreOwnerTag) recordOwnerCheck(this.deps.replica, this.deps.host, ownership, this.hint());
    this.reportOwnership(ownership);
    if (ignoreOwnerTag) return;
    await writeOwnerTag(this.deps.host, this.deps.replica, this.engine, ownership);
  }

  private reportOwnership(ownership: Ownership | null): void {
    const json = JSON.stringify(ownership);
    if (ownership === null || json === this.reportedOwnership) return;
    this.reportedOwnership = json;
    guarded(this.deps.host.logger, 'ownership event', () =>
      this.deps.host.sessionEvents.emit('vault:session-ownership', { lineageId: this.deps.lineageId }),
    );
  }

  /** This device's owner hint for the signed-in account; null signed out. */
  private hint(): string | null {
    const userId = this.deps.host.account.userId();
    return userId === null ? null : ownerHint(this.deps.lineageId, userId);
  }

  /** 5.5: publishing held only by the server flag resumes when it clears, not at the next safety poll. */
  private onSessionsRefreshed(): void {
    const seen = this.serverSideFilesFlag(this.deps.host.clock.now());
    const cleared = this.serverFlagSeen && !seen;
    this.serverFlagSeen = seen;
    if (cleared && !this.inactive()) guarded(this.deps.host.logger, 'side-file flag cleared', () => this.engine?.trigger('session-hint'));
  }

  private serverSideFilesFlag(nowMs: number): boolean {
    return uncoveredSideFilesFlag(this.deps.lease, this.deps.replica, this.deps.host.logger, nowMs);
  }

  private onLeaseChanged(): void {
    if (this.deps.lease.isConfirmed(this.deps.host.clock.now())) this.endConflict();
    this.updateBadge();
  }

  private endConflict(): void {
    this.displacement.cancelReconnectTimer();
    this.conflictHolders = [];
  }

  /**
   * 6.3 step 5: a server error is never a denial. The user did answer, so no "unanswered" soft
   * lock; the device stays unconfirmed (claims apply) and the next denied retry asks again. A
   * refused take-over goes the same way: the dialog closed with the answer.
   */
  private takeoverNotGranted(result: 'unconfirmed' | 'denied', reason: string): void {
    this.endConflict();
    guarded(this.deps.host.logger, 'conflict re-arm', () => this.heartbeat?.conflictAnswered());
    this.deps.host.logger.warn(`${P} take-over after reconnect not granted; continuing unconfirmed`, { result, reason });
  }

  /**
   * The vault locked, closed, was displaced or signed out while the take-over was asked: the
   * answer belongs to a session that no longer runs, so nothing of it applies.
   */
  private async takeoverAnsweredTooLate(result: AcquireResult): Promise<void> {
    this.deps.host.logger.info(`${P} take-over answer after the vault closed ignored`, { result: result.kind });
    if (result.kind === 'granted') await releaseLateGrant(this.parts(), result.leaseId, this.pendingPublish());
  }

  private onPublished(marker: AppDot): void {
    this.deps.lease.markerPublished(marker);
    this.beatSoon();
  }

  /** A heartbeat soon, never synchronously inside the engine's call. */
  private beatSoon(): void {
    if (this.heartbeat === null || this.closing || this.beatTimer !== null) return;
    this.beatTimer = this.deps.host.timers.setTimeout(() => {
      this.beatTimer = null;
      void this.heartbeat?.beatNow();
    }, 0);
  }

  // ---------- state helpers ----------

  private facts(): FileFacts {
    const hint = readOr(this.deps.host.logger, 'file hint', () => this.engine?.parts().binding.fileHint() ?? null, null);
    return factsFromHint(hint, this.deps.fileName);
  }

  /** Unreadable counts as pending, as in the final cycle: a release cannot keep the server's flag. */
  private pendingPublish(): boolean {
    if (this.finalPending !== null) return this.finalPending;
    return readOr(this.deps.host.logger, 'pending flag', () => this.deps.replica?.local().pendingPublish ?? false, true);
  }

  /** Offline badge (shared vaults, signed in, lease not confirmed). */
  private updateBadge(): void {
    const status = this.engine?.parts().status;
    if (!this.deps.shared || status === undefined) return;
    const { host, lease } = this.deps;
    const offline = host.account.userId() !== null && !lease.isConfirmed(host.clock.now()) && !this.closing;
    guarded(host.logger, 'session badge', () => status.setSessionBadge(offline ? 'offline-device-check' : null));
  }

  private parts(): CloseParts {
    return {
      host: this.deps.host,
      ids: this.ids,
      client: this.deps.client,
      lease: this.deps.lease,
      replica: this.deps.replica,
      engine: this.engine,
      heartbeat: this.heartbeat,
      realtime: this.realtime,
      staleWait: this.staleWait,
    };
  }

  /** Closing, displacing or soft-locked: no lease action, claims check or displacement starts. */
  private inactive(): boolean {
    return this.closing || this.displacement.inProgress() || this.displacement.softLocked();
  }

  private cancelTimers(): void {
    this.claims.cancel();
    this.beatTimer?.cancel();
    this.beatTimer = null;
  }

  private async teardownAll(): Promise<void> {
    this.cancelTimers();
    await teardown(this.parts());
  }

  // ---------- lock and quit (6.4, 7.5) ----------

  private close(kind: FinalKind, releaseTimeoutMs: number): Promise<ReleaseOutcome> {
    if (this.closed === null) this.closed = this.runClose(kind, releaseTimeoutMs);
    return this.closed;
  }

  private async runClose(kind: FinalKind, releaseTimeoutMs: number): Promise<ReleaseOutcome> {
    const { host, lease } = this.deps;
    const displacing = this.displacement.settled();
    if (displacing !== null) {
      // The displaced save publishes and releases (6.6 steps 2-3); the caller closes W only after it.
      const outcome = await displacing;
      return { published: outcome.changesSaved, pendingPublish: !outcome.changesSaved, released: false };
    }
    this.closing = true;
    this.cancelTimers();
    this.displacement.cancelReconnectTimer();
    guarded(host.logger, 'stale wait', () => this.staleWait?.dispose());
    const final = await runFinalCycle(this.parts(), kind);
    this.finalPending = final.pendingPublish;
    await stopRunning(this.parts());
    this.displacement.cancelReconnectTimer();
    const released = await releaseLease(this.parts(), final.pendingPublish, releaseTimeoutMs);
    guarded(host.logger, 'lease released', () => lease.onReleased());
    closeWorkingCopy(this.parts());
    const published = final.published || !final.pendingPublish;
    host.logger.info(`${P} vault closed`, { kind, published, released });
    return { published, pendingPublish: final.pendingPublish, released };
  }
}
