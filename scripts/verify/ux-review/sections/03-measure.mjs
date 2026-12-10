export default async (h) => {
  return h.d.page.evaluate(() => {
    const p = document.querySelector('[data-sidebar-panel]');
    const pr = p.getBoundingClientRect();
    const out = { panel: pr.toJSON(), scrollW: p.scrollWidth, clientW: p.clientWidth, overflowers: [] };
    for (const el of p.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > pr.right + 1) out.overflowers.push({ tag: el.tagName, cls: (el.className || '').toString().slice(0, 90), text: (el.innerText || '').slice(0, 40), right: Math.round(r.right) });
    }
    out.overflowers = out.overflowers.slice(0, 12);
    // scrollable ancestors
    out.scrollers = [...p.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').map((e) => ({ cls: e.className.toString().slice(0, 80), sw: e.scrollWidth, cw: e.clientWidth, ox: getComputedStyle(e).overflowX })).slice(0, 8);
    return out;
  });
};
