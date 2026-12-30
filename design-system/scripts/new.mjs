// Makes a new part that works, with its page, its notes and a test: npm run design:new SessionPicker
//
//   npm run design:new SessionPicker -- --group Patterns     the group it stands in on the catalogue's list
import path from "node:path";
import { DESIGN } from "./lib/files.mjs";
import { DEFAULT_GROUP, makePart, refusal } from "./lib/newPart.mjs";
import { readOptions } from "./lib/options.mjs";

const { values: opts, positionals } = readOptions({ group: { type: "string", default: DEFAULT_GROUP } });
const [name, ...more] = positionals;
const no = more.length > 0 ? `Name one part at a time. Options stand after "--": npm run design:new ${name} -- --group Patterns` : refusal(DESIGN, name, opts.group);

if (no) {
  console.error(no);
  process.exitCode = 2;
} else {
  const folder = path.basename(DESIGN);
  console.log(`${makePart(DESIGN, name, opts.group).map((file) => `${folder}/${file}`).join("\n")}

It works as it is. Now make it yours:
  npm run design                 see it at http://localhost:1430/?part=${name}
  npx vitest run ${folder}/components/${name}
  npm run design:check

To take it back, delete its folder and its line in index.ts.`);
}
