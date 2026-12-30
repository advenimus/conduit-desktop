// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FakeClock, RecordingEmitter } from '../../sync/__tests__/host-fakes.js';
import type { DisplacementReason, SessionDisplacedEvent, SessionEventMap } from '../host.js';
import { DEVICE_CAP_NOTICE_WINDOW_MS, oneDeviceCapNotice } from '../device-cap-notice.js';

function displaced(lineageId: string, reason: DisplacementReason): SessionDisplacedEvent {
  return {
    lineageId,
    reason,
    byDeviceName: 'iPhone',
    openConnections: 0,
    runningJobs: 0,
    changesSaved: true,
    fileName: `${lineageId}.conduit`,
    minVersion: null,
    released: false,
    deviceCap: 5,
  };
}

function setup() {
  const clock = new FakeClock();
  const inner = new RecordingEmitter<SessionEventMap>();
  const emitter = oneDeviceCapNotice(inner, clock);
  return { clock, inner, emitter };
}

describe('oneDeviceCapNotice', () => {
  it('a device-cap lockout of several vaults sends one notice and one overlay, not one per vault', () => {
    const { inner, emitter } = setup();
    for (const id of ['A', 'B', 'C']) emitter.emit('vault:session-displacing', { lineageId: id, reason: 'device_cap', byDeviceName: 'iPhone' });
    for (const id of ['B', 'A', 'C']) emitter.emit('vault:session-displaced', displaced(id, 'device_cap'));
    expect(inner.of('vault:session-displacing').map((e) => e.lineageId)).toEqual(['A']);
    expect(inner.of('vault:session-displaced').map((e) => e.lineageId)).toEqual(['B']);
  });

  it('other reasons and other events always pass, one per vault', () => {
    const { inner, emitter } = setup();
    emitter.emit('vault:session-displaced', displaced('A', 'device_cap'));
    emitter.emit('vault:session-displaced', displaced('B', 'takeover'));
    emitter.emit('vault:session-displaced', displaced('C', 'plan_limit'));
    emitter.emit('vault:session-ownership', { lineageId: 'A' });
    emitter.emit('vault:session-conflict', { lineageId: 'A', holders: [], answerByMs: 0, cause: 'device_cap', deviceCap: 5 });
    expect(inner.events.map((e) => e.channel)).toEqual([
      'vault:session-displaced',
      'vault:session-displaced',
      'vault:session-displaced',
      'vault:session-ownership',
      'vault:session-conflict',
    ]);
  });

  it('a later lockout, after the window, gets its own notice', async () => {
    const { clock, inner, emitter } = setup();
    emitter.emit('vault:session-displaced', displaced('A', 'device_cap'));
    await clock.advance(DEVICE_CAP_NOTICE_WINDOW_MS - 1);
    emitter.emit('vault:session-displaced', displaced('B', 'device_cap'));
    await clock.advance(1);
    emitter.emit('vault:session-displaced', displaced('C', 'device_cap'));
    expect(inner.of('vault:session-displaced').map((e) => e.lineageId)).toEqual(['A', 'C']);
  });
});
