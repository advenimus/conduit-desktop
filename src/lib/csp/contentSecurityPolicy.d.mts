export declare const RELEASE_NOTES_ORIGIN: "https://raw.githubusercontent.com";
/** The 'sha256-…' source of every inline <script> in the page, in page order. */
export declare function inlineScriptHashes(html: string): string[];
/** The policy text: strict when packaged, plus Vite's preamble and HMR socket on the dev server. */
export declare function contentSecurityPolicy(options: { dev: boolean; scriptHashes?: string[] }): string;
/** Puts the policy's <meta> first in <head>; throws when there is no head or a script comes before it. */
export declare function injectContentSecurityPolicy(html: string, policy: string, fileName: string): string;
/** The finished page with its policy: hashes the page's inline scripts when packaged. */
export declare function applyContentSecurityPolicy(html: string, options: { dev: boolean; fileName: string }): string;
