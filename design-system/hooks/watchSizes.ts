/** Calls back when an element or one of its children changes size, and when a child comes, goes or moves. */
export function watchSizes(el: HTMLElement, changed: () => void): () => void {
  const sizes = new ResizeObserver(changed);
  // Watching an element again reports it once, so a change of children always calls back.
  const watch = () => {
    sizes.disconnect();
    for (const watched of [el, ...el.children]) sizes.observe(watched);
  };
  watch();
  const children = new MutationObserver(watch);
  children.observe(el, { childList: true });
  return () => {
    children.disconnect();
    sizes.disconnect();
  };
}
