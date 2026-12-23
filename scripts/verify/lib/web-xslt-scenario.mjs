// Trust suite scenario: no web page can run XSLT in the app's own browser, whether the page asks
// for it with a script, with a stylesheet instruction, or as a public alert document (which Chromium
// would let through on its own), in the page itself or in a frame from another site.

import { launchTrustDevice } from './trust-flows.mjs';
import { startPageServer } from './page-server.mjs';
import { mainEval } from './ui.mjs';
import { openWebSession } from './web-host-flows.mjs';

const RAN = 'XSLT-RAN';
const SOURCE = 'source-text';
const STYLESHEET = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/">'
  + `<html><body><p>${RAN}</p></body></html></xsl:template></xsl:stylesheet>`;
const styled = (root) => `<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="/style.xsl"?>${root}`;
const SCRIPT_PAGE = `<!doctype html><body>${SOURCE}<script>
document.currentScript.remove(); // its own text names the marker
try {
  const parse = (text) => new DOMParser().parseFromString(text, 'text/xml');
  const processor = new XSLTProcessor();
  processor.importStylesheet(parse(${JSON.stringify(STYLESHEET)}));
  document.body.append(processor.transformToDocument(parse('<r/>')).documentElement.textContent);
} catch (err) { document.body.append(' refused: ' + err.name); }
</script></body>`;

const DOCUMENTS = {
  '/script.html': ['text/html', SCRIPT_PAGE],
  '/plain.xml': ['text/xml', styled(`<r><i>${SOURCE}</i></r>`)],
  '/alert.xml': ['text/xml', styled(`<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>${SOURCE}</identifier></alert>`)],
  '/style.xsl': ['text/xsl', STYLESHEET],
};
const PAGES = ['/script.html', '/plain.xml', '/alert.xml'];

function serve(req, res) {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  // 127.0.0.1 and localhost are two sites to the browser, so the frame gets its own process.
  const [type, body] = pathname === '/frame.html'
    ? ['text/html', `<!doctype html><iframe src="http://localhost:${req.socket.localPort}${searchParams.get('of')}"></iframe>`]
    : DOCUMENTS[pathname] ?? ['text/plain', ''];
  res.writeHead(200, { 'content-type': type });
  res.end(body);
}

/** The text of the document at `docUrl`, wherever it shows in a web view: the page or a frame in it. */
function documentText(device, docUrl) {
  return mainEval(device, async ({ webContents }, url) => {
    const frame = webContents.getAllWebContents().flatMap((wc) => wc.mainFrame.framesInSubtree).find((f) => f.url === url);
    return frame ? frame.executeJavaScript('document.readyState === "complete" ? document.documentElement.textContent : ""') : '';
  }, docUrl, { label: 'read the document' });
}

export async function webPagesRunNoXslt(ctx) {
  const device = await launchTrustDevice(ctx, 'tr27');
  await ctx.flows.enterLocalMode(device);
  const server = await startPageServer(ctx.run, 'stop XSLT pages', serve);
  const framed = server.url.replace('127.0.0.1', 'localhost');
  const ran = [];
  for (const page of PAGES) {
    for (const [where, open, doc] of [
      ['page', `${server.url}${page}`, `${server.url}${page}`],
      ['cross-site frame', `${server.url}/frame.html?of=${page}`, `${framed}${page}`],
    ]) {
      await openWebSession(device, open);
      let text = '';
      await ctx.waitFor(async () => {
        text = await documentText(device, doc);
        return text.includes(SOURCE) || text.includes(RAN);
      }, { timeoutMs: 15_000, label: `${page} loads in a ${where}` });
      if (text.includes(RAN)) ran.push(`${page} (${where})`);
    }
  }
  ctx.checkEqual(ran, [], 'no page or frame ran XSLT');
  ctx.step(`${PAGES.length} kinds of page, each alone and in a cross-site frame, showed their source and ran no XSLT`);
}
