import { useLayoutEffect, useRef, useState } from "react";
import { cx } from "../shared/cx";
import { FIELD_BOX, fieldEdge } from "../shared/surfaces";

export interface TreeRowRename {
  /** The name to start from. */
  value: string;
  /** Says what the field is for: "Rename web-01". */
  label: string;
  /** Enter, or leaving the field, hands over what was typed. Escape hands over null: keep the name. */
  onDone: (name: string | null) => void;
}

/** The field in a tree row's name place. Its text stands exactly where the name stood. */
export function RenameField({ value, label, onDone }: TreeRowRename) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <span className="-ml-1.5 min-w-0 flex-1">
      <input
        ref={ref}
        type="text"
        aria-label={label}
        className={cx("block h-control-sm w-full min-w-0 px-1.25 text-body", FIELD_BOX, fieldEdge())}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone(text);
          if (e.key === "Escape") onDone(null);
        }}
        onBlur={() => onDone(text)}
        // Pressing in the field places the cursor or picks a word; it does not select or open the row.
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      />
    </span>
  );
}
