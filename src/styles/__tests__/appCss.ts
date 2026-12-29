import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Root } from "postcss";
import { compileCss } from "../../../design-system/scripts/lib/cssTokens";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function readRepoFile(...segments: string[]): string {
  return fs.readFileSync(path.join(REPO_ROOT, ...segments), "utf8");
}

/** The app's whole stylesheet: the design system plus the app's own rules. */
export function compileIndexCss(): Promise<Root> {
  return compileCss(readRepoFile("src", "index.css"), path.join(REPO_ROOT, "src", "index.css"), REPO_ROOT);
}
