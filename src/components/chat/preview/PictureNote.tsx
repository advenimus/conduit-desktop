/** The words in place of a picture there is none of. */
export function PictureNote({ children = "Click to show it" }: { children?: string }) {
  return <p className="flex h-full items-center justify-center text-meta text-ink-muted">{children}</p>;
}
