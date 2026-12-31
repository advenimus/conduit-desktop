import { useState, useRef, useCallback, useId } from "react";
import { TabPanel, Tabs, Textarea, type TabItem } from "@conduit/design-system";
import MarkdownRenderer from "./MarkdownRenderer";
import type { ToolbarAction } from "./markdownToolbar";
import FormattingBar from "./FormattingBar";
import { formatSecretRef } from "../../lib/kb";

type EditorTab = "write" | "preview";

const TABS: ReadonlyArray<TabItem<EditorTab>> = [
  { value: "write", label: "Write" },
  { value: "preview", label: "Preview" },
];

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minRows?: number;
  /** The saved entry this text belongs to; enables storing a secret right away. */
  ownerId?: string;
}

export default function MarkdownEditor({ value, onChange, placeholder = "Write markdown...", minRows = 8, ownerId }: MarkdownEditorProps) {
  const [tab, setTab] = useState<EditorTab>("write");
  const idBase = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleToolbar = useCallback(
    (action: ToolbarAction) => {
      if ("separator" in action) return;
      const ta = textareaRef.current;
      if (!ta) return;
      const result = action.action(ta, value);
      onChange(result.text);
      // Restore focus and selection after React re-render
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(result.selStart, result.selEnd);
      });
    },
    [value, onChange]
  );

  const insertRef = useCallback(
    ({ id, label }: { id: string; label: string }) => {
      const ta = textareaRef.current;
      const at = ta?.selectionStart ?? value.length;
      const end = ta?.selectionEnd ?? at;
      const lineStart = value.lastIndexOf("\n", at - 1) + 1;
      // A label's "|" would split a Markdown table cell.
      const inTable = value.slice(lineStart).trimStart().startsWith("|");
      const ref = formatSecretRef(id, inTable ? null : label);
      onChange(value.slice(0, at) + ref + value.slice(end));
      requestAnimationFrame(() => {
        ta?.focus();
        ta?.setSelectionRange(at + ref.length, at + ref.length);
      });
    },
    [value, onChange]
  );

  return (
    <div className="overflow-hidden rounded-md border border-edge bg-input has-[textarea:focus]:border-focus forced-colors:has-[textarea:focus]:outline-2">
      <div className="border-b border-hairline">
        <Tabs idBase={idBase} items={TABS} value={tab} onChange={setTab} />
      </div>

      <TabPanel idBase={idBase} value={tab}>
        {tab === "write" ? (
          <>
            <FormattingBar onAction={handleToolbar} ownerId={ownerId} onInsertRef={insertRef} className="flex h-part-title items-center border-b border-hairline px-2" />
            <Textarea
              ref={textareaRef}
              bare
              resizable
              mono
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              rows={minRows}
            />
          </>
        ) : (
          <div className="min-h-32 overflow-y-auto px-3 py-2.5">
            {value.trim() ? (
              <MarkdownRenderer content={value} />
            ) : (
              <p className="text-body text-ink-muted">Nothing to preview</p>
            )}
          </div>
        )}
      </TabPanel>
    </div>
  );
}
