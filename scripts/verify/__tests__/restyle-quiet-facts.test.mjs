// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { compareInventory, extractControlsInPage } from '../lib/inventory.mjs';
import { QUIET_FACTS, quietFactsQuery, readQuietFactsInPage, wrongQuietFacts } from '../lib/restyle/quiet-facts.mjs';

// jsdom has no layout and no innerText: everything has a box, and innerText leaves out invisible text as a browser does.
const visibleText = (node) => {
  if (node.nodeType === Node.TEXT_NODE) return node.parentElement.closest('[style*="visibility: hidden"]') ? '' : node.textContent;
  return [...node.childNodes].map(visibleText).join(' ');
};
const clientRects = Element.prototype.getClientRects;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get() { return visibleText(this); } });
  Element.prototype.getClientRects = () => [{}];
  globalThis.CSS ??= { escape: (s) => s };
});
afterAll(() => {
  delete HTMLElement.prototype.innerText;
  Element.prototype.getClientRects = clientRects;
});
afterEach(() => document.body.replaceChildren());

const row = (name, meta) => `<div role="treeitem"><span title="${name}">${name}</span>${meta === undefined ? '' : `<span data-meta="">${meta}</span>`}</div>`;

/** The Vaults pane as the restyle suite sees it, without (`facts` false) or with the quiet facts. */
function pane({ facts = true, name = 'web-01', address = '10.0.10.11' } = {}) {
  document.body.innerHTML = `<div data-pane=""><section data-cv-vault-name="Acme" aria-label="Acme">
    <button title="Acme"><span>Acme</span>${facts ? '<span data-cv-vault-count="">19 entries</span>' : ''}</button>
    <div role="tree" aria-label="Acme entries">
      ${row('Production', facts ? '7' : undefined)}
      ${row(name, facts ? address : undefined)}
      ${row('Runbook')}
    </div></section></div>`;
}

const read = (skipWords) => extractControlsInPage({ roots: ['[data-pane]'], probes: [], extra: '[role=treeitem]', skipWords }).items;
const lost = (before, after) => compareInventory({ screen: 's', kind: 'controls', items: before }, { screen: 's', kind: 'controls', items: after }).lines;

describe('the words of a control', () => {
  it('leave out the quiet facts, wherever the control holds them', () => {
    pane({ facts: false });
    const before = read(QUIET_FACTS);
    pane();
    expect(read(QUIET_FACTS)).toEqual(before);
    expect(before.map((c) => c.text)).toContain('web-01');
  });

  it('keep them for a caller that asks for nothing to be left out', () => {
    pane();
    expect(read().map((c) => c.text)).toEqual(expect.arrayContaining(['web-01 10.0.10.11', 'Acme 19 entries', 'Production 7']));
  });

  it('still catch a row that was renamed', () => {
    pane({ facts: false });
    const before = read(QUIET_FACTS);
    pane({ name: 'web-09' });
    expect(lost(before, read(QUIET_FACTS))).toEqual(expect.arrayContaining(['missing    {"tag":"div","role":"treeitem","text":"web-01"}', 'unexpected {"tag":"div","role":"treeitem","text":"web-09"}']));
  });

  it('keep what stands outside a tree row under the same mark', () => {
    document.body.innerHTML = '<div data-pane=""><button>Sync <span data-meta="">3</span></button></div>';
    expect(read(QUIET_FACTS)).toEqual([{ tag: 'button', text: 'Sync 3' }]);
  });

  it('still list a control that stands among the facts', () => {
    document.body.innerHTML = '<div data-pane=""><div role="treeitem">web-01<span data-meta=""><button>Copy</button></span></div></div>';
    expect(read(QUIET_FACTS)).toEqual([{ tag: 'div', role: 'treeitem', text: 'web-01' }, { tag: 'button', text: 'Copy' }]);
  });

  it('leave the page as it was', () => {
    pane();
    document.querySelector('[data-meta]').setAttribute('style', 'color: red;');
    const html = document.body.innerHTML;
    read(QUIET_FACTS);
    expect(document.body.innerHTML).toBe(html);
  });
});

describe('the picture on an "Open now" card', () => {
  const card = (name, screen, hook = 'data-cv-home-open="s1"') => {
    document.body.innerHTML = `<div data-pane=""><button ${hook}><span inert=""><div data-cv-session-preview="terminal"><pre>${screen}</pre></div></span><span>${name}</span></button></div>`;
  };

  it('is not part of the card\'s words, so a card is compared by its name', () => {
    card('web-01', '$ uptime');
    expect(read(QUIET_FACTS)).toEqual([{ tag: 'button', text: 'web-01' }]);
  });

  it('is read like any other words in a card elsewhere in the app', () => {
    card('web-01', '$ uptime', 'data-cv-chat-session=""');
    expect(read(QUIET_FACTS)).toEqual([{ tag: 'button', text: '$ uptime web-01' }]);
  });
});

describe('the quiet facts, read on purpose', () => {
  const expected = { vault: 'Acme', count: '19 entries', rows: { 'web-01': '10.0.10.11', Runbook: '', Production: '7' } };
  const found = () => readQuietFactsInPage(quietFactsQuery('[data-pane]', expected));

  it('passes when every fact is there', () => {
    pane();
    expect(wrongQuietFacts(expected, found())).toEqual([]);
  });

  it('names each fact that is missing, wrong or should not be there', () => {
    pane({ address: 'https://10.0.10.11' });
    document.querySelector('[data-cv-vault-count]').remove();
    document.querySelector('[title=Runbook]').insertAdjacentHTML('afterend', '<span data-meta="">notes</span>');
    expect(wrongQuietFacts(expected, found())).toEqual([
      'the count of Acme is not there, not "19 entries"',
      'web-01 shows "https://10.0.10.11", not "10.0.10.11"',
      'Runbook shows "notes", not nothing',
    ]);
  });

  it('says when a row is gone', () => {
    pane({ name: 'web-09' });
    expect(wrongQuietFacts(expected, found())).toEqual(['web-01 is not there, not "10.0.10.11"']);
  });
});
