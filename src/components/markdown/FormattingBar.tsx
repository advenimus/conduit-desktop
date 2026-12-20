import { Fragment, useRef, useState } from "react";
import { IconButton, Menu, MenuItem, MenuSeparator, Popover, cx } from "../ui";
import AddSecretPopover from "./AddSecretPopover";
import { toolbarActions, type ToolbarAction } from "./markdownToolbar";

type Action = Exclude<ToolbarAction, { separator: true }>;

/** The actions split at the separators: text style, headings, links, blocks, secrets. */
const GROUPS: Action[][] = toolbarActions.reduce<Action[][]>(
  (groups, action) => ("separator" in action ? [...groups, []] : [...groups.slice(0, -1), [...groups[groups.length - 1], action]]),
  [[]],
);
/** Groups that stay in the bar at any width; the rest move into More when the bar is narrow. */
const ALWAYS_SHOWN = 2;

interface FormattingBarProps {
  onAction: (action: Action) => void;
  /** The entry new secret refs belong to; no Add secret button without one. */
  ownerId?: string;
  onInsertRef?: (ref: { id: string; label: string }) => void;
  className?: string;
}

function Divider({ className }: { className?: string }) {
  return <div aria-hidden className={cx("mx-1 h-4 w-px shrink-0 bg-divider", className)} />;
}

/** One row that never wraps: under 576px of its own width the later groups sit behind More. */
export default function FormattingBar({ onAction, ownerId, onInsertRef, className }: FormattingBarProps) {
  const moreRef = useRef<HTMLSpanElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const overflow = GROUPS.slice(ALWAYS_SHOWN);

  return (
    <div className={cx("@container", className)}>
      <div className="flex flex-nowrap items-center gap-0.5">
        {GROUPS.map((group, g) => {
          const collapsible = g >= ALWAYS_SHOWN;
          return (
            <Fragment key={g}>
              {g > 0 && <Divider className={collapsible ? "hidden @xl:block" : undefined} />}
              {group.map((action) => (
                <IconButton
                  key={action.title}
                  size="sm"
                  icon={action.icon}
                  label={action.title}
                  className={collapsible ? "hidden @xl:inline-flex" : undefined}
                  onClick={() => onAction(action)}
                />
              ))}
            </Fragment>
          );
        })}
        <span ref={moreRef} className="@xl:hidden">
          <IconButton size="sm" icon="ellipsis" label="More formatting" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)} />
        </span>
        <Popover anchorRef={moreRef} open={moreOpen} onClose={() => setMoreOpen(false)} padding={false}>
          <Menu aria-label="More formatting" onClose={() => setMoreOpen(false)}>
            {overflow.map((group, g) => (
              <Fragment key={g}>
                {g > 0 && <MenuSeparator />}
                {group.map((action) => (
                  <MenuItem key={action.title} icon={action.icon} onSelect={() => onAction(action)}>
                    {action.title}
                  </MenuItem>
                ))}
              </Fragment>
            ))}
          </Menu>
        </Popover>
        {ownerId && onInsertRef && <AddSecretPopover ownerId={ownerId} onInsert={onInsertRef} />}
      </div>
    </div>
  );
}
