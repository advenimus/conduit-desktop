import { chromium } from "playwright-core";

const AT_ONCE = 4;

/** One line for each complaint, with the first pages that have it. */
const asLines = (complaints) =>
  [...complaints].map(([text, names]) => {
    const [first, second, third, ...more] = names;
    return `${[first, second, third].filter(Boolean).join(", ")}${more.length > 0 ? ` and ${more.length} more` : ""}: ${text}`;
  });

/** Runs `work(page, job, note)` for every job in a hidden Chrome, a few at a time. Returns what the pages complained about. */
export async function visitPages(jobs, work, { nameOf = String, ...look } = {}) {
  const complaints = new Map();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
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
