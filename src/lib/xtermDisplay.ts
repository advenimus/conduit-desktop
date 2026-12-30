import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { keepColors } from "./terminalColors";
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
  const dropContext = () => {
    for (const canvas of added) canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  };
  return {
    onContextLoss: (listener) => addon.onContextLoss(listener),
    dropContext,
    dispose: () => {
      addon.dispose();
      dropContext();
    },
  };
}

/** The display of an xterm terminal, which it opens in `element` once that is first shown. */
export function createXtermDisplay(terminal: Terminal, fitAddon: FitAddon, element: HTMLElement): TerminalDisplay {
  const applyColors = keepColors(terminal);
  // Under forced colors the terminal's theme is the system's already. The page's own repainting would take
  // away what xterm draws with boxes when it has no WebGL: the cursor, the selection, inverse text.
  element.classList.add("forced-color-adjust-none");
  return new TerminalDisplay({
    isShown: () => isElementShown(element),
    open: () => {
      terminal.open(element);
      applyColors();
    },
    park: () => terminal.element?.remove(),
    unpark: () => {
      if (terminal.element) element.appendChild(terminal.element);
    },
    fit: () => fitAddon.fit(),
    startWebgl: () => startWebgl(terminal),
    budget: webglBudget,
  });
}
