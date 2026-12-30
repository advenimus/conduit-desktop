import { useId, useMemo, useState } from "react";
import { Button, SettingsRow, TextInput } from "@conduit/design-system";
import { HINT } from "../settings-styles";
import {
  BUILT_IN_TERMINAL_FONT,
  buildTerminalFontStack,
  isFontInstalled,
  listInstalledFontFamilies,
  sanitizeFontFamily,
} from "../../../lib/terminalFont";

const PREVIEW_TEXT = "~/conduit $ ls -la  0O 1lI {} =>";
// Powerline, Git, folder and Linux icons from the Nerd Font private use area. The built-in fonts lack them, so only a chosen font shows them.
const PREVIEW_ICONS = "      ";

const BROWSE_MESSAGES = {
  unsupported: "Conduit can't list fonts here. Type the font name instead.",
  denied: "Conduit wasn't allowed to list your fonts. Type the font name instead.",
  failed: "Could not list your fonts. Type the font name instead.",
} as const;

function browseErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return BROWSE_MESSAGES.denied;
  console.error("[TerminalFontField] Could not list the installed fonts:", err);
  return BROWSE_MESSAGES.failed;
}

function fieldError(value: string, safe: string, found: boolean | null): string | undefined {
  if (value.trim() && !safe) return "Font names can't contain quotes, commas, semicolons, brackets or backslashes.";
  if (found === false) return `"${safe}" was not found on this computer. Terminals will use the built-in fonts.`;
  return undefined;
}

interface TerminalFontFieldProps {
  value: string;
  onChange: (fontFamily: string) => void;
}

export default function TerminalFontField({ value, onChange }: TerminalFontFieldProps) {
  const listId = useId();
  const inputId = useId();
  const errorId = useId();
  const [installed, setInstalled] = useState<string[] | null>(null);
  const [browseMessage, setBrowseMessage] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const safe = sanitizeFontFamily(value);

  const found = useMemo(() => {
    if (!safe) return null;
    if (installed) return installed.some((family) => family.toLowerCase() === safe.toLowerCase());
    return isFontInstalled(safe);
  }, [safe, installed]);

  const browse = async () => {
    setBrowsing(true);
    try {
      const families = await listInstalledFontFamilies();
      // Kept, an empty list would call every font missing.
      if (!families?.length) {
        setBrowseMessage(BROWSE_MESSAGES.unsupported);
        return;
      }
      setInstalled(families);
      setBrowseMessage(`${families.length} fonts found. Start typing in the box to pick one.`);
    } catch (err) {
      setBrowseMessage(browseErrorMessage(err));
    } finally {
      setBrowsing(false);
    }
  };

  const error = fieldError(value, safe, found);
  return (
    <SettingsRow
      title="Font family"
      htmlFor={inputId}
      description="Any installed font, such as a Nerd Font; the built-in fonts fill in anything it lacks."
      wide
    >
      <div className="space-y-2">
        <TextInput
          id={inputId}
          value={value}
          placeholder={BUILT_IN_TERMINAL_FONT}
          list={installed ? listId : undefined}
          spellCheck={false}
          autoComplete="off"
          invalid={error !== undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        {error && (
          <p id={errorId} data-cv-error="" className="text-meta text-danger">
            {error}
          </p>
        )}
        {installed && (
          <datalist id={listId}>
            {installed.map((family) => (
              <option key={family} value={family} />
            ))}
          </datalist>
        )}
        <div className="flex items-center gap-3">
          <Button size="sm" onClick={browse} loading={browsing} loadingLabel="Listing fonts...">
            Browse installed fonts
          </Button>
          {browseMessage && <span className={HINT}>{browseMessage}</span>}
        </div>
        <div
          data-cv-terminal-font-preview=""
          aria-label="Font preview"
          className="overflow-hidden whitespace-pre rounded-md bg-well px-3 py-2 text-body text-ink"
          style={{ fontFamily: buildTerminalFontStack(safe) }}
        >
          {safe ? PREVIEW_TEXT + PREVIEW_ICONS : PREVIEW_TEXT}
        </div>
      </div>
    </SettingsRow>
  );
}
