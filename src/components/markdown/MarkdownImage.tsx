import type { ComponentPropsWithoutRef } from "react";

/**
 * The app's pages load no remote images (their Content-Security-Policy), so an image in markdown,
 * from notes or an agent's reply, shows as a link that opens in the browser.
 */
export default function MarkdownImage({ src, alt }: ComponentPropsWithoutRef<"img">) {
  const label = alt?.trim() || (typeof src === "string" ? src : "");
  if (typeof src !== "string" || !src) return label ? <span>{label}</span> : null;
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" title={src}>
      {label}
    </a>
  );
}
