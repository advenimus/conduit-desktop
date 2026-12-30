export default async (h) => h.d.page.evaluate(() => {
  const row = [...document.querySelectorAll('[data-sidebar-panel] [draggable=true]')].find((e) => e.innerText.startsWith('Archive'));
  return row.querySelector('span').outerHTML.slice(0, 900);
});
