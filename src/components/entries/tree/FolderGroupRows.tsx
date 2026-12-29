import type { ReactNode } from "react";
import { SECTION_LABEL_CLASS, cx } from "@conduit/design-system";

const BETWEEN = " / ";

/** The last folder tells one path from the next, so it stays whole and the folders above it are cut, down to their dots. */
function Path({ path }: { path: string }) {
  const end = path.lastIndexOf(BETWEEN);
  if (end < 0) return <span className="truncate">{path}</span>;
  return (
    <>
      <span className="min-w-0 truncate">{path.slice(0, end)}</span>
      <span className="max-w-[calc(100%-1rem)] shrink-0 truncate whitespace-pre">{path.slice(end)}</span>
    </>
  );
}

/** Search results and favorites of one folder, under its path. */
export default function FolderGroupRows({ path, children }: { path: string; children: ReactNode }) {
  const label = path === "/" ? "Root" : path;
  return (
    <div role="group" aria-label={label} className="mt-2 first:mt-0">
      <div aria-hidden="true" className={cx("flex h-row items-center pr-3 pl-2", SECTION_LABEL_CLASS)} title={label}>
        <Path path={label} />
      </div>
      {children}
    </div>
  );
}
