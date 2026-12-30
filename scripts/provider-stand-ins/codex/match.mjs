// Compares a message from the client with the one the recording's client sent at that point.

/** Fields the recording's client sent that a client may leave out (spike-only or per-user values). */
const OPTIONAL = new Set(['env', 'args', 'ephemeral']);
/** Ids the app-server handed out: a client must send back exactly the recorded ones. */
const ROUTING_IDS = new Set(['threadId', 'turnId', 'lastTurnId', 'expectedTurnId']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const SERVER_KEY = /^mcp_servers\.[^.]+$/;

/** Fields present in `recorded` but missing from `actual`, as dotted paths; routing ids that differ too. */
export function missingFields(recorded, actual, at = '') {
  const problems = [];
  if (Array.isArray(recorded)) {
    if (recorded.length > 0 && Array.isArray(actual)) for (const item of actual) problems.push(...missingFields(recorded[0], item, `${at}[]`));
    return problems;
  }
  if (!isObject(recorded)) return problems;
  if (!isObject(actual)) return [`${at || 'params'} (expected an object)`];
  for (const [key, value] of Object.entries(recorded)) {
    if (key.includes('<') || OPTIONAL.has(key)) continue;
    const where = at ? `${at}.${key}` : key;
    if (SERVER_KEY.test(key) && isObject(value)) {
      const servers = Object.keys(actual).filter((k) => SERVER_KEY.test(k) && isObject(actual[k]));
      if (servers.length === 0) problems.push(`${at ? `${at}.` : ''}mcp_servers.<server>`);
      for (const server of servers) problems.push(...missingFields(value, actual[server], `${at ? `${at}.` : ''}${server}`));
      continue;
    }
    if (!(key in actual)) {
      problems.push(where);
      continue;
    }
    if (ROUTING_IDS.has(key) && actual[key] !== value) {
      problems.push(`${where} is ${JSON.stringify(actual[key])}, the recording has ${JSON.stringify(value)}`);
      continue;
    }
    problems.push(...missingFields(value, actual[key], where));
  }
  return problems;
}

/** String values in a recorded answer that the client's answer must repeat (for example action or decision). */
export function differentAnswers(recorded, actual, at = 'result') {
  if (typeof recorded === 'string') return recorded === actual ? [] : [`${at} is ${JSON.stringify(actual)}, the recording has ${JSON.stringify(recorded)}`];
  if (!isObject(recorded)) return [];
  if (!isObject(actual)) return [`${at} (expected an object)`];
  return Object.entries(recorded).flatMap(([k, v]) => differentAnswers(v, actual[k], `${at}.${k}`));
}

/** Why `actual` is not the client message the recording expects next, or [] when it is. */
export function compareClientMessage(recorded, actual) {
  if (recorded.method !== undefined) {
    const isRequest = recorded.id !== undefined;
    if (actual.method !== recorded.method) return [`the recording's client sent "${recorded.method}" here; this client sent ${actual.method ? `"${actual.method}"` : 'a response'}`];
    if (isRequest !== (actual.id !== undefined)) return [`"${recorded.method}" was a ${isRequest ? 'request' : 'notification'} in the recording`];
    return missingFields(recorded.params ?? {}, actual.params ?? {}).map((p) => `${recorded.method}: ${p}`);
  }
  if (actual.method !== undefined || actual.id !== recorded.id) {
    return [`the recording's client answered server request ${recorded.id} here; this client sent ${actual.method ? `"${actual.method}"` : `an answer to ${actual.id}`}`];
  }
  if (recorded.error) return actual.error ? [] : ['the recording answered with an error here'];
  return [...missingFields(recorded.result, actual.result, 'result'), ...differentAnswers(recorded.result, actual.result)];
}
