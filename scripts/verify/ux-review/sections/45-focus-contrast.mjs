import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d } = h;
  await d.page.mouse.click(700, 600);
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] input[aria-label="Search all open vaults"]').focus());
  const res = [];
  for (let i = 0; i < 4; i++) {
    await d.page.keyboard.press('Tab');
    await sleep(80);
    res.push(await d.page.evaluate(() => {
      const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
      const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const e = document.activeElement; const cs = getComputedStyle(e);
      let bg = { r: 255, g: 255, b: 255 }; for (let p = e.parentElement; p; p = p.parentElement) { const c = parse(getComputedStyle(p).backgroundColor); if (c.a >= 1) { bg = c; break; } }
      const oc = parse(cs.outlineColor); const [x, y] = [lum(oc), lum(bg)].sort((a, b) => b - a);
      return { label: (e.getAttribute('aria-label') || e.title || '').slice(0, 30), outline: `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor} offset ${cs.outlineOffset}`, ratio: Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100 };
    }));
  }
  return res;
};
