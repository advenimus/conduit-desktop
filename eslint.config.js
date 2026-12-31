import tseslint from "typescript-eslint";

const APP_IMPORT = "^(@/|electron$|electron/|(\\.{1,2}/)+(src|electron|mcp)(/|$))";

export default tseslint.config(
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "design-system/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    // The design system knows nothing about the app around it; the app plugs in through design-system/host.ts.
    files: ["design-system/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: APP_IMPORT,
              message: "Nothing in design-system/ imports from the app. Take it as a prop, or add it to design-system/host.ts.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: `:matches(ImportExpression, TSImportType) Literal[value=/${APP_IMPORT.replaceAll("/", "\\/")}/]`,
          message: "Nothing in design-system/ imports from the app, not even late or for a type.",
        },
      ],
    },
  },
  {
    files: ["electron/**/*.ts", "relay/**/*.ts", "mcp/src/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["scripts/**/*.{ts,mjs,cjs}", "design-system/**/*.{js,jsx,mjs}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["appwrite/**/*.{ts,mjs}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // Build and packaging hooks run under plain node and must stay CommonJS.
    files: ["scripts/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    ignores: [
      "dist/**",
      "dist-electron/**",
      "node_modules/**",
      "release/**",
      "**/dist/**",
      "freerdp-helper/**",
    ],
  },
);
