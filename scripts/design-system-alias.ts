import { fileURLToPath } from "node:url";

const inDesignSystem = (file: string): string => fileURLToPath(new URL(`../design-system/${file}`, import.meta.url));

/** Where the app and its tests find the design system. tsconfig.json says the same to TypeScript. */
export const designSystemAlias = [
  { find: /^@conduit\/design-system$/, replacement: inDesignSystem("index.ts") },
  { find: /^@conduit\/design-system\/icons$/, replacement: inDesignSystem("icons/index.ts") },
];
