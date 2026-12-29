// Writes tokens/tokens.json from the CSS: npm run design:tokens
import { DESIGN } from "./lib/files.mjs";
import { writeTokens } from "./lib/tokens.mjs";

console.log(await writeTokens(DESIGN));
