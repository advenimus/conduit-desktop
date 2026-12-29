import { useRef } from "react";
import { cx } from "@conduit/design-system";
import { PictureNote } from "./PictureNote";
import { useWebPicture } from "./useWebPicture";

/** A web page that fills a card's picture box from its top, or stands in it `whole`; never stretched. */
export function WebCardPicture({ sessionId, whole = false }: { sessionId: string; whole?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const src = useWebPicture(ref, sessionId);
  return (
    <div ref={ref} className={cx("h-full", whole && "bg-well")}>
      {src && <img src={src} alt="" className={whole ? "size-full object-contain" : "size-full object-cover object-top"} />}
      {src === "" && <PictureNote />}
    </div>
  );
}
