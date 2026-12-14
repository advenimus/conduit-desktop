// Measures a chat's transcript in the real layout at a given pane width: whether the chat scrolls
// sideways, and what reaches past the column outside a box that scrolls on its own (a table's or a
// code block's).

export const WRAP_WIDTHS = Object.freeze([340, 440, 600, 760, 1000]);

export function measureTranscript(device, width) {
  return device.page.evaluate((w) => {
    const root = document.querySelector('[data-cv-chat]');
    root.style.setProperty('width', `${w}px`, 'important');
    root.style.setProperty('flex', 'none', 'important');
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const column = root.querySelector('[data-cv-chat-transcript]');
      const scroller = column.parentElement;
      const box = column.getBoundingClientRect();
      const scrollsOnItsOwn = (el) => {
        for (let a = el.parentElement; a && a !== column; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true;
        return false;
      };
      const outside = [];
      for (const el of column.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || scrollsOnItsOwn(el)) continue;
        if (r.right > box.right + 1 || r.left < box.left - 1) outside.push(`${el.tagName.toLowerCase()} ${Math.round(r.left - box.left)}..${Math.round(r.right - box.right)}`);
      }
      const table = column.querySelector('[data-cv-chat-agent] table');
      const pre = column.querySelector('[data-cv-chat-agent] [data-cv-code-block] pre');
      resolve({
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        columnWidth: Math.round(box.width),
        outside: outside.slice(0, 6),
        tableBoxScrolls: table ? getComputedStyle(table.parentElement).overflowX === 'auto' : null,
        codeScrolls: pre ? getComputedStyle(pre).overflowX : null,
      });
    })));
  }, width);
}
