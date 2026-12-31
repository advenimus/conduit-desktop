// What a few seconds, a free port or a temporary folder change on screen is written the same way on
// every run, right before a picture is taken: the text is rewritten in the page, the picture is
// taken, and the real text goes back. The control lists go through the same rules.

/** [pattern source, flags, replacement], applied in order. Sources, not RegExp, because they travel to the page. */
export const RULES = Object.freeze([
  // Any time of day in the first half hour of the fixed clock (clock.mjs) is its start.
  ['\\b10:(2[4-9]|[345]\\d)(:\\d{2})?(\\s?[AP]M)?\\b', 'g', '10:24$3'],
  ['\\b(?:[0-9]|1\\d) minutes? ago\\b', 'g', 'just now'],
  ['\\b\\d+ seconds? ago\\b', 'g', 'just now'],
  ['\\b(?:\\d+s|[1-3]m) ago\\b', 'g', 'just now'],
  ['\\bJust now\\b', 'g', 'just now'],
  // The server dates a team's members by the real time.
  ['\\bJoined [A-Z][a-z]{2} \\d{1,2}, \\d{4}', 'g', 'Joined Mar 14, 2028'],
  // A countdown, and the versions the bug report names.
  ['\\bin \\d+ seconds\\b', 'g', 'in 60 seconds'],
  ['\\b(OS|Electron|Node): v?\\d[\\d.]*', 'g', '$1: 1.0.0'],
  ['\\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\b', 'g', '1a2b3c4d-0000-4000-8000-000000000001'],
  // A safety number comes from a key made for the run.
  ['\\b(?:[0-9A-Z]{4} ){4}[0-9A-Z]{4}\\b', 'g', 'A1B2 C3D4 E5F6 G7H8 J9K0'],
  ['(127\\.0\\.0\\.1|localhost):\\d{4,5}', 'g', '$1:8080'],
  ['/(?:private/)?tmp/cv-[0-9a-f]{6}/[a-z][a-z0-9-]*/', 'g', '~/'],
  ['/[^\\s"]*/\\.verify/[^/\\s"]+/', 'g', '~/'],
  ['\\bverify-[\\w.-]+@conduit\\.local\\b', 'g', 'alex@acme.example'],
]);

export function canonicalText(text) {
  if (typeof text !== 'string') return text;
  return RULES.reduce((out, [source, flags, to]) => out.replace(new RegExp(source, flags), to), text);
}

/**
 * In a page: rewrites the text the rules match, until restoreInPage. React writes "Joined {date}" as two
 * text nodes, so neighbors are read as one text: the first gets all of it and the rest are empty. When
 * the app updates one of them meanwhile (a countdown), the picture's text stays and the new one is kept.
 */
export function canonicalizeInPage(rules) {
  const compiled = rules.map(([source, flags, to]) => [new RegExp(source, flags), to]);
  const runs = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (runs.length > 0 && node.previousSibling !== null && runs.at(-1).at(-1) === node.previousSibling) runs.at(-1).push(node);
    else runs.push([node]);
  }
  const held = new Map();
  for (const run of runs) {
    const before = run.map((n) => n.nodeValue).join('');
    const after = compiled.reduce((out, [re, to]) => out.replace(re, to), before);
    if (after !== before) run.forEach((node, i) => held.set(node, { real: node.nodeValue, shown: i === 0 ? after : '' }));
  }
  for (const [node, { shown }] of held) node.nodeValue = shown;
  // The address of a web page stands in a field. No event is sent, so the app never hears of the change.
  const fields = new Map();
  for (const field of document.querySelectorAll('input:not([type="password"])')) {
    const shown = compiled.reduce((out, [re, to]) => out.replace(re, to), field.value);
    if (shown === field.value) continue;
    fields.set(field, { real: field.value, shown });
    field.value = shown;
  }
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      const text = held.get(target);
      if (!text || target.nodeValue === text.shown) continue;
      text.real = target.nodeValue;
      target.nodeValue = text.shown;
    }
  });
  observer.observe(document.body, { characterData: true, subtree: true });
  globalThis.__cvCanonical = { held, fields, observer };
  return held.size;
}

/** In a page: puts the real text back. */
export function restoreInPage() {
  const { held, fields, observer } = globalThis.__cvCanonical ?? {};
  if (!held) return;
  observer.disconnect();
  for (const [node, { real, shown }] of held) if (node.nodeValue === shown) node.nodeValue = real;
  for (const [field, { real, shown }] of fields) if (field.value === shown) field.value = real;
  globalThis.__cvCanonical = null;
}
