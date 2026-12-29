// A page like any other: React, Tailwind and the installed design system, with no app and no catalogue around it.
// `npm run design:standalone` puts it in a folder of its own, with a copy of the design system in node_modules.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyAppearanceAttributes, DEFAULT_SCHEME } from "@conduit/design-system";
import { bootIconPack } from "@conduit/design-system/icons";
import "./page.css";

const SHOWS = import.meta.glob("./node_modules/@conduit/design-system/components/*/*.show.tsx", { eager: true, import: "default", exhaustive: true });

const params = new URLSearchParams(window.location.search);
const name = params.get("part");
const show = Object.entries(SHOWS).find(([file]) => file.endsWith(`/${name}.show.tsx`))?.[1];
if (!show) throw new Error(`No part is called ${name}`);

applyAppearanceAttributes(document.documentElement, { mode: params.get("mode") === "dark" ? "dark" : "light", scheme: DEFAULT_SCHEME });

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <main className="space-y-8 bg-sheet p-8 text-body text-ink">
      {show.examples.map(({ title, render: Example }) => (
        <section key={title} data-example={title}>
          <h2 className="mb-3 text-heading font-semibold">{title}</h2>
          <Example />
        </section>
      ))}
    </main>
  </StrictMode>,
);

await Promise.all([bootIconPack(), document.fonts.ready]);
document.documentElement.setAttribute("data-page-ready", "");
