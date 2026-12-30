// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { describe, expect, it } from "vitest";
import { takePicture, visitPages } from "../lib/browser.mjs";

const hasChrome = await chromium.launch({ channel: "chrome", headless: true }).then(
  (browser) => browser.close().then(() => true),
  () => false,
);

describe.skipIf(!hasChrome)("the hidden Chrome that takes the pictures", () => {
  it(
    "draws scroll bars, as the app does",
    async () => {
      const widths = [];
      const complaints = await visitPages(["a list"], async (page) => {
        await page.setContent('<style>::-webkit-scrollbar { width: 8px }</style><div id="list" style="height:40px;width:100px;overflow-y:auto"><div style="height:200px"></div></div>');
        widths.push(await page.evaluate(() => document.getElementById("list").offsetWidth - document.getElementById("list").clientWidth));
      });
      expect(complaints).toEqual([]);
      expect(widths).toEqual([8]);
    },
    60_000,
  );

  // As in the catalogue: a long page, and on it a scrolling box that flex layout sizes and that is as wide as the page allows.
  const LONG_PAGE = `<!doctype html><style>body { margin: 0 } ::-webkit-scrollbar { width: 8px } ::-webkit-scrollbar-thumb { background: #ff0000 }</style>
    <section id="part" style="display:flex;flex-direction:column;height:40px"><div style="flex:1;min-height:0;overflow-y:auto"><div style="height:200px"></div></div></section>
    <div style="height:2000px"></div>`;

  /** How many pixels of the picture have the thumb's red, read back by the page itself. */
  const redIn = (page, file) =>
    page.evaluate(async (data) => {
      const image = Object.assign(new Image(), { src: `data:image/png;base64,${data}` });
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
      let red = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 0) red += 1;
      return { red, height: image.height };
    }, fs.readFileSync(file).toString("base64"));

  it(
    "shows the thumb of a scrolling box in a picture of a long page, and in one of a single example",
    async () => {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "design-pictures-"));
      const found = [];
      try {
        const complaints = await visitPages(
          ["whole", "one"],
          async (page, job) => {
            const file = path.join(folder, `${job}.png`);
            await page.setContent(LONG_PAGE);
            await takePicture(page, file, job === "one" ? page.locator("#part") : null);
            found.push({ job, ...(await redIn(page, file)) });
          },
          { viewport: { width: 400, height: 300 } },
        );
        expect(complaints).toEqual([]);
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
      const of = (job) => found.find((entry) => entry.job === job);
      expect(of("whole").height).toBe(2040);
      expect(of("whole").red).toBeGreaterThan(20);
      expect(of("one").red).toBeGreaterThan(20);
    },
    60_000,
  );

  // Every 100px band has its number as its red value, so a part of the page drawn in the wrong place shows.
  const banded = (bands) => `<!doctype html><style>body { margin: 0 } div { height: 100px }</style>${Array.from({ length: bands }, (_, i) => `<div style="background:rgb(${i},0,0)"></div>`).join("")}`;

  const wrongBands = (page, file, bands) =>
    page.evaluate(
      async ({ data, count }) => {
        const image = Object.assign(new Image(), { src: `data:image/png;base64,${data}` });
        await image.decode();
        const context = Object.assign(document.createElement("canvas"), { width: 1, height: image.height }).getContext("2d");
        context.drawImage(image, 0, 0, 1, image.height, 0, 0, 1, image.height);
        const pixels = context.getImageData(0, 0, 1, image.height).data;
        return Array.from({ length: count }, (_, i) => i).filter((i) => Math.abs(pixels[(i * 100 + 50) * 4] - i) > 2).length;
      },
      { data: fs.readFileSync(file).toString("base64"), count: bands },
    );

  it(
    "takes a long page only once it is all drawn",
    async () => {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "design-pictures-"));
      const wrong = [];
      try {
        await visitPages(
          ["long pages"],
          async (page) => {
            // One picture in three came out wrong without the wait, so ten find it.
            for (const [i, bands] of [20, 30, 40, 60, 20, 30, 40, 60, 30, 40].entries()) {
              const file = path.join(folder, `${i}.png`);
              await page.setViewportSize({ width: 400, height: 300 });
              await page.setContent(banded(bands));
              await page.screenshot();
              await takePicture(page, file);
              wrong.push(await wrongBands(page, file, bands));
            }
          },
          { viewport: { width: 400, height: 300 } },
        );
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
      expect(wrong).toEqual(Array(10).fill(0));
    },
    60_000,
  );
});
