import { IconButton, SECTION_LABEL_CLASS } from "@conduit/design-system";

/** The title and Close button of a picker; the title starts where the words of the rows and the drawings below it start. */
export default function PickerHead({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="mb-1 flex shrink-0 items-center justify-between px-3">
      <span className={SECTION_LABEL_CLASS}>{title}</span>
      <IconButton size="sm" icon="close" label="Close" onClick={onClose} className="-mr-1" />
    </div>
  );
}
