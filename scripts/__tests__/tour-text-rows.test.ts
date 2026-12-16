// @vitest-environment jsdom
// What a tour clip's crop edge must not cut: the lines inside a text area taller than a row, placeholder included.
import { afterEach, describe, expect, it } from 'vitest';

interface Box { x: number; y: number; w: number; h: number }
const { textRows } = (await import('../verify/lib/tour-capture.mjs' as string)) as {
  textRows(page: { evaluate<A>(fn: (arg: A) => unknown, arg: A): unknown }): Promise<Box[]>;
};

const page = { evaluate: <A,>(fn: (arg: A) => unknown, arg: A) => fn(arg) };

function messageBox(value = '') {
  // jsdom computes no default overflow and does not expand the shorthand; every ancestor here lets its content show.
  for (const el of [document.documentElement, document.body]) el.style.cssText = 'overflow-x: visible; overflow-y: visible';
  document.body.innerHTML = '<div style="overflow-x: visible; overflow-y: visible"><textarea placeholder="Message Claude" style="padding-top: 10px; border-top-width: 1px; line-height: 20px; font-size: 13px"></textarea></div>';
  const box = document.querySelector('textarea')!;
  box.value = value;
  box.getBoundingClientRect = () => ({ left: 0, right: 400, top: 100, bottom: 180, x: 0, y: 100, width: 400, height: 80 }) as DOMRect;
  (Element.prototype as unknown as { checkVisibility(): boolean }).checkVisibility = () => true;
  (document as unknown as { getAnimations(): Animation[] }).getAnimations = () => [];
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the rows a crop edge must not cut', () => {
  it("count the placeholder line of an empty message box taller than a row", async () => {
    messageBox();
    expect(await textRows(page)).toEqual([{ x: 0, y: 111, w: 400, h: 20 }]);
  });

  it('count each line typed in it', async () => {
    messageBox('df -h\nls');
    expect(await textRows(page)).toEqual([{ x: 0, y: 111, w: 400, h: 20 }, { x: 0, y: 131, w: 400, h: 20 }]);
  });
});
