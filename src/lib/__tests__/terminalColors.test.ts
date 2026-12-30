import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepColors } from "../terminalColors";

const ASK_BACKGROUND = "\x1b]11;?\x07";

let terminal: Terminal;
let answers: string[];
let applyColors: () => void;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  terminal = new Terminal({ theme: { foreground: "#ededed", background: "#121314", cursor: "#ededed", red: "#ef4444" } });
  answers = [];
  terminal.onData((data) => answers.push(data));
  applyColors = keepColors(terminal);
});

afterEach(() => {
  terminal.dispose();
  vi.unstubAllGlobals();
});

const prints = (text: string) => new Promise<void>((resolve) => terminal.write(text, resolve));

describe("a terminal that was never shown", () => {
  it("answers a color question with the color the program set", async () => {
    await prints("\x1b]11;#FF8000\x07");
    await prints(ASK_BACKGROUND);
    expect(answers).toEqual(["\x1b]11;rgb:ffff/8080/0000\x1b\\"]);
  });

  it("answers a color question with the theme's color when the program set none", async () => {
    await prints("\x1b]10;?\x07" + ASK_BACKGROUND + "\x1b]12;?\x07");
    expect(answers).toEqual([
      "\x1b]10;rgb:eded/eded/eded\x1b\\",
      "\x1b]11;rgb:1212/1313/1414\x1b\\",
      "\x1b]12;rgb:eded/eded/eded\x1b\\",
    ]);
  });

  it("answers for the 256 numbered colors too, several in one go", async () => {
    await prints("\x1b]4;1;#102030;200;#a0b0c0\x07");
    await prints("\x1b]4;1;?;200;?\x07");
    expect(answers).toEqual(["\x1b]4;1;rgb:1010/2020/3030\x1b\\", "\x1b]4;200;rgb:a0a0/b0b0/c0c0\x1b\\"]);
  });

  it("answers for a numbered color the program never set as xterm would", async () => {
    await prints("\x1b]4;1;?;16;?;110;?;231;?;232;?;255;?\x07");
    expect(answers).toEqual([
      "\x1b]4;1;rgb:efef/4444/4444\x1b\\",
      "\x1b]4;16;rgb:0000/0000/0000\x1b\\",
      "\x1b]4;110;rgb:8787/afaf/d7d7\x1b\\",
      "\x1b]4;231;rgb:ffff/ffff/ffff\x1b\\",
      "\x1b]4;232;rgb:0808/0808/0808\x1b\\",
      "\x1b]4;255;rgb:eeee/eeee/eeee\x1b\\",
    ]);
  });

  it("answers two questions asked in one go", async () => {
    await prints("\x1b]10;?;?\x07");
    expect(answers).toEqual(["\x1b]10;rgb:eded/eded/eded\x1b\\", "\x1b]11;rgb:1212/1313/1414\x1b\\"]);
  });

  it("goes back to the theme's color when the program resets one", async () => {
    await prints("\x1b]10;#010101\x07\x1b]11;#020202\x07\x1b]4;1;#030303;2;#040404\x07");
    await prints("\x1b]111\x07\x1b]104;1\x07");
    await prints("\x1b]10;?;?\x07\x1b]4;1;?;2;?\x07");
    expect(answers).toEqual([
      "\x1b]10;rgb:0101/0101/0101\x1b\\",
      "\x1b]11;rgb:1212/1313/1414\x1b\\",
      "\x1b]4;1;rgb:efef/4444/4444\x1b\\",
      "\x1b]4;2;rgb:0404/0404/0404\x1b\\",
    ]);
  });

  it("goes back to the theme's numbered colors when the program resets them all", async () => {
    await prints("\x1b]10;#010101\x07\x1b]4;1;#030303;16;#040404\x07\x1b]104\x07");
    await prints("\x1b]10;?\x07\x1b]4;1;?;16;?\x07");
    expect(answers).toEqual([
      "\x1b]10;rgb:0101/0101/0101\x1b\\",
      "\x1b]4;1;rgb:efef/4444/4444\x1b\\",
      "\x1b]4;16;rgb:0000/0000/0000\x1b\\",
    ]);
  });
});

describe("a terminal that is shown for the first time", () => {
  const show = () => {
    terminal.open(document.createElement("div"));
    applyColors();
  };

  const background = () => terminal.element?.querySelector<HTMLElement>(".xterm-scrollable-element")?.style.backgroundColor;

  it("has the colors the program set before, and types no late answer into the shell", async () => {
    await prints("\x1b]11;rgb:0/8/f\x07" + ASK_BACKGROUND);
    answers = [];
    show();
    await prints("");
    expect(background()).toBe("rgb(0, 136, 255)");
    expect(answers).toEqual([]);
  });

  it("leaves colors to xterm from then on", async () => {
    await prints("\x1b]11;#ff8000\x07");
    show();
    await prints("");
    terminal.options.theme = { background: "#ffffff" };
    await prints(ASK_BACKGROUND);
    expect(answers).toEqual(["\x1b]11;rgb:ffff/ffff/ffff\x1b\\"]);
  });

  it("keeps the newest color when more output was still waiting to be read", async () => {
    await prints("\x1b]11;#ff8000\x07\x1b]4;1;#ff8000\x07");
    terminal.write("\x1b]11;#102030\x07\x1b]104;1\x07" + ASK_BACKGROUND);
    show();
    await prints("\x1b]4;1;?\x07");
    expect(background()).toBe("rgb(16, 32, 48)");
    expect(answers).toEqual(["\x1b]11;rgb:1010/2020/3030\x1b\\", "\x1b]4;1;rgb:efef/4444/4444\x1b\\"]);
  });
});
