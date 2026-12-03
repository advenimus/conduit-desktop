// @vitest-environment node
/** Who drives each open session: the agent that opened it, or the user after Take over. */
import { describe, expect, it, vi } from 'vitest';
import { MANUAL, SessionRegistry, externalAgent, type SessionRecord, type SessionOpener } from '../session-record.js';
import { SessionDrivers } from '../session-drivers.js';

const AGENT = externalAgent({ id: 'agent-a', pid: 101, client: 'claude-code' });

function record(id: string, openedBy: SessionOpener, createdAt = 1): SessionRecord {
  return {
    session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: createdAt,
    origin: { vault: null, entryId: null, openedBy },
  };
}

function setup() {
  const registry = new SessionRegistry();
  const drivers = new SessionDrivers(registry);
  return { registry, drivers };
}

describe('who drives a session', () => {
  it('the agent drives a session an agent opened, including one that sent no name', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-agent', AGENT));
    registry.register(record('s-unnamed', externalAgent(null)));
    expect(drivers.driverOf('s-agent')).toBe('agent');
    expect(drivers.driverOf('s-unnamed')).toBe('agent');
  });

  it('the user drives a manual session, and any session the record does not hold', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-manual', MANUAL));
    expect(drivers.driverOf('s-manual')).toBe('user');
    expect(drivers.driverOf('s-unknown')).toBe('user');
  });
});

describe('Take over and Hand back', () => {
  it('Take over gives the user an agent session; Hand back gives it to the agent again', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-1', AGENT));

    expect(drivers.takeOver('s-1')).toBe(true);
    expect(drivers.driverOf('s-1')).toBe('user');
    expect(drivers.isTakenOver('s-1')).toBe(true);

    expect(drivers.handBack('s-1')).toBe(true);
    expect(drivers.driverOf('s-1')).toBe('agent');
    expect(drivers.isTakenOver('s-1')).toBe(false);
  });

  it('a manual session or one not open cannot be taken over', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-manual', MANUAL));
    expect(drivers.takeOver('s-manual')).toBe(false);
    expect(drivers.takeOver('s-gone')).toBe(false);
    expect(drivers.isTakenOver('s-manual')).toBe(false);
    expect(drivers.isTakenOver('s-gone')).toBe(false);
  });

  it('taking over twice keeps it with the user; handing back one not taken over changes nothing', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-1', AGENT));
    registry.register(record('s-2', AGENT));
    expect(drivers.takeOver('s-1')).toBe(true);
    expect(drivers.takeOver('s-1')).toBe(true);
    expect(drivers.driverOf('s-1')).toBe('user');
    expect(drivers.handBack('s-2')).toBe(false);
    expect(drivers.driverOf('s-2')).toBe('agent');
  });

  it('a taken-over session that ends is forgotten: a new session under the same id is the agent\'s', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-1', AGENT, 1));
    drivers.takeOver('s-1');

    registry.delete('s-1');
    expect(drivers.isTakenOver('s-1')).toBe(false);

    registry.register(record('s-1', AGENT, 2));
    expect(drivers.driverOf('s-1')).toBe('agent');
  });

  it('a session replaced under the same id without ending is not taken over', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-1', AGENT, 1));
    drivers.takeOver('s-1');
    registry.register(record('s-1', AGENT, 2));
    expect(drivers.isTakenOver('s-1')).toBe(false);
    expect(drivers.driverOf('s-1')).toBe('agent');
  });

  it('tells its listeners after Take over, Hand back and a taken-over session ending, and not otherwise', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-1', AGENT));
    registry.register(record('s-2', AGENT));
    const listener = vi.fn();
    drivers.onChange(listener);

    drivers.takeOver('s-1');
    expect(listener).toHaveBeenCalledTimes(1);
    drivers.takeOver('s-1');
    drivers.takeOver('s-gone');
    drivers.handBack('s-2');
    expect(listener).toHaveBeenCalledTimes(1);
    drivers.handBack('s-1');
    expect(listener).toHaveBeenCalledTimes(2);

    drivers.takeOver('s-1');
    registry.delete('s-2');
    expect(listener).toHaveBeenCalledTimes(3);
    registry.delete('s-1');
    expect(listener).toHaveBeenCalledTimes(4);
  });
});

describe('the user\'s own input', () => {
  it('is refused while the agent drives, and allowed on manual, unknown and taken-over sessions', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-agent', AGENT));
    registry.register(record('s-manual', MANUAL));
    expect(drivers.userInputRefusal('s-agent')).toBe('An agent is driving this session. You can watch; take over to use it.');
    expect(drivers.userInputRefusal('s-manual')).toBeNull();
    expect(drivers.userInputRefusal('s-unknown')).toBeNull();
    drivers.takeOver('s-agent');
    expect(drivers.userInputRefusal('s-agent')).toBeNull();
  });
});

describe('a record that changes without telling', () => {
  it('a session replaced under the same id is not taken over even before any change is heard', () => {
    const held = new Map<string, SessionRecord>();
    const drivers = new SessionDrivers({ get: (id) => held.get(id), onChange: () => undefined });
    held.set('s-1', record('s-1', AGENT, 1));
    drivers.takeOver('s-1');
    held.set('s-1', record('s-1', AGENT, 2));
    expect(drivers.isTakenOver('s-1')).toBe(false);
    expect(drivers.driverOf('s-1')).toBe('agent');
  });
});

describe('forgetting an ended session', () => {
  it('tells its listeners once, not again on later changes', () => {
    const { registry, drivers } = setup();
    registry.register(record('s-1', AGENT));
    drivers.takeOver('s-1');
    const listener = vi.fn();
    drivers.onChange(listener);
    registry.delete('s-1');
    registry.register(record('s-2', MANUAL));
    registry.register(record('s-3', MANUAL));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
