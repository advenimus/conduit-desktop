export default async (h) => ({ screen: await h.ctx.flows.currentScreen(h.d), text: await h.d.page.evaluate(() => document.body.innerText.slice(0, 200)) });
