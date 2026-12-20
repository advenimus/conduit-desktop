export default async (h) => h.d.page.evaluate(() => {
  const b = document.querySelector('[data-cv-vault-trust="trusted"] button');
  if (!b) return 'no badge';
  const chain = []; for (let e = b; e && chain.length < 8; e = e.parentElement) chain.push({ tag: e.tagName, bg: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color, op: getComputedStyle(e).opacity });
  return chain;
});
