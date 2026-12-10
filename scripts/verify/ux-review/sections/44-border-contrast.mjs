import { dispatchDocumentEvent, sleep } from '../../lib/ui.mjs';
import { clickInTopDialog } from '../../lib/restyle-data.mjs';
export default async (h) => {
  const { d, ids } = h;
  await dispatchDocumentEvent(d, 'conduit:edit-entry', ids.db);
  await sleep(900);
  const r = await d.page.evaluate(() => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a >= 1) return c; } return { r: 255, g: 255, b: 255 }; };
    const blend = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) });
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
    const out = [];
    for (const el of document.querySelectorAll('[data-dialog-content] input, [data-dialog-content] button')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el); const bg = bgOf(el);
      const border = blend(parse(cs.borderTopColor), bg);
      out.push({ tag: el.tagName, label: (el.getAttribute('aria-label') || el.placeholder || el.innerText || '').slice(0, 24), borderW: cs.borderTopWidth, borderRatio: ratio(border, bg), fillRatio: ratio(blend(parse(cs.backgroundColor), bg), bg) });
    }
    return out.slice(0, 14);
  });
  await clickInTopDialog(d, 'Cancel');
  return r;
};
