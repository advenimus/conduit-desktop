import { useEffect, useRef, useState, type RefObject } from "react";
import { ListRow, Popover, SearchInput, SECTION_LABEL_CLASS, cx } from "@conduit/design-system";
import { ICON_CATEGORIES, resolveIcon } from "./iconRegistry";
import PickerHead from "./PickerHead";

interface IconChoicesProps {
  value: string | null;
  onSelect: (icon: string | null) => void;
  onClose: () => void;
  customColor?: string | null;
}

interface IconPickerProps extends IconChoicesProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
}

export default function IconPicker({ open, anchorRef, ...choices }: IconPickerProps) {
  return (
    <Popover data-popover="" anchorRef={anchorRef} open={open} onClose={choices.onClose} closeOnEscape={false} padding={false} className="w-75">
      <IconChoices {...choices} />
    </Popover>
  );
}

/** Apart from the popover, so each opening starts with an empty search. */
function IconChoices({ value, onSelect, onClose, customColor }: IconChoicesProps) {
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const query = search.toLowerCase().replace(/^icon/, "");

  const filteredCategories = ICON_CATEGORIES.map((cat) => ({
    ...cat,
    icons: cat.icons.filter((i) =>
      i.name.toLowerCase().replace(/^icon/, "").includes(query)
    ),
  })).filter((cat) => cat.icons.length > 0);

  const iconStyle = customColor ? { color: customColor } : undefined;

  const pick = (icon: string | null) => {
    onSelect(icon);
    onClose();
  };

  return (
    // One height, so the panel stays on its button while a search makes the list shorter.
    <div className="flex h-90 flex-col p-2">
      <PickerHead title="Icon" onClose={onClose} />

      <div className="mb-1 shrink-0">
        <SearchInput ref={searchRef} value={search} onChange={setSearch} placeholder="Search icons" />
      </div>

      <ListRow wideInset selected={value === null} onClick={() => pick(null)} className="shrink-0">
        Use default
      </ListRow>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {filteredCategories.map((cat) => (
          <div key={cat.label} className="mt-3">
            <p className={cx("mb-1 px-3", SECTION_LABEL_CLASS)}>{cat.label}</p>
            <div className="grid grid-cols-6 justify-items-center gap-y-1">
              {cat.icons.map(({ name }) => {
                const IconComp = resolveIcon(name);
                const selected = value === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => pick(name)}
                    {...(selected ? { "data-selected": "" } : {})}
                    className={cx(
                      "flex size-9 items-center justify-center rounded-md border transition-colors",
                      selected ? "border-edge bg-selected text-ink" : "border-transparent text-ink-secondary hover:bg-hover",
                    )}
                    title={name.replace(/^Icon/, "")}
                  >
                    {IconComp && <IconComp size={20} style={iconStyle} />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {filteredCategories.length === 0 && (
          <p className="py-4 text-center text-meta text-ink-muted wrap-anywhere">No icons match "{search}"</p>
        )}
      </div>
    </div>
  );
}
