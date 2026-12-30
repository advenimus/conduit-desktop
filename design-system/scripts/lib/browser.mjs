import { chromium } from "playwright-core";

const AT_ONCE = 4;

/** One line for each complaint, with the first pages that have it. */
const asLines = (complaints) =>
  [...complaints].map(([text, names]) => {
    const [first, second, third, ...more] = names;
    return `${[first, second, third].filter(Boolean).join(", ")}${more.length > 0 ? ` and ${more.length} more` : ""}: ${text}`;
  });

/**
 * Saves a picture of the whole page, or of one element. The window is made as tall as the page first: Chrome's own
 * full-page capture loses the scroll bar of a box that flex layout sized. The picture waits for two drawn frames,
 * or parts of the page can still show what the smaller window had there.
 */
export async function takePicture(page, file, element = null) {
  const { width, height } = page.viewportSize();
  const whole = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width, height: Math.max(height, whole) });
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  await (element ?? page).screenshot({ path: file, animations: "disabled" });
}

/** Runs `work(page, job, note)` for every job in a hidden Chrome, a few at a time. Returns what the pages complained about. */
export async function visitPages(jobs, work, { nameOf = String, ...look } = {}) {
  const complaints = new Map();
  // Headless Chrome hides scroll bars unless told not to, and a picture without them is not what the app shows.
  const browser = await chromium.launch({ channel: "chrome", headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const context = await browser.newContext(look);
    const queue = [...jobs];
    const visit = async (job) => {
      const page = await context.newPage();
      const note = (text) => complaints.set(text, (complaints.get(text) ?? new Set()).add(nameOf(job)));
      page.on("console", (message) => message.type() === "error" && note(message.text()));
      page.on("pageerror", (error) => note(error.message));
      page.on("requestfailed", (request) => note(`could not load ${request.url()}`));
      page.on("response", (response) => response.status() >= 400 && note(`${response.status()} for ${response.url()}`));
      try {
        await work(page, job, note);
      } catch (error) {
        note(error.message.split("\n")[0]);
      } finally {
        await page.close();
      }
    };
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let job = queue.shift(); job !== undefined; job = queue.shift()) await visit(job);
      }),
    );
  } finally {
    await browser.close();
  }
  return asLines(complaints);
}
