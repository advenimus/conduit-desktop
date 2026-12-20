import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { TerminalDisplay, WebglBudget, isElementShown, type WebglRenderer } from "./terminalDisplay";

// Half the browser's per-page limit of about 16, leaving room for terminals on screen past it.
const MAX_WEBGL_TERMINALS = 8;
const webglBudget = new WebglBudget(MAX_WEBGL_TERMINALS);

function canvasesOf(terminal: Terminal): Set<HTMLCanvasElement> {
  return new Set(terminal.element?.querySelectorAll("canvas") ?? []);
}

/**
 * Loads the WebGL addon. Its dispose leaves the context to garbage collection, and until then the
 * context still counts against the browser's limit, so disposing also loses the context outright.
 */
function startWebgl(terminal: Terminal): WebglRenderer {
  const before = canvasesOf(terminal);
  const addon = new WebglAddon();
  try {
    terminal.loadAddon(addon);
  } catch (err) {
    addon.dispose();
    throw err;
  }
  const added = [...canvasesOf(terminal)].filter((canvas) => !before.has(canvas));
  return {
    onContextLoss: (listener) => addon.onContextLoss(listener),
    dispose: () => {
      addon.dispose();
      for (const canvas of added) canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** The display of an opened xterm terminal drawn into `element`. */
export function createXtermDisplay(terminal: Terminal, fitAddon: FitAddon, element: HTMLElement): TerminalDisplay {
  return new TerminalDisplay({
    isShown: () => isElementShown(element),
    fit: () => fitAddon.fit(),
    startWebgl: () => startWebgl(terminal),
    budget: webglBudget,
  });
}
