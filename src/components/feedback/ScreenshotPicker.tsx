import { Button, Card, IconButton } from "@conduit/design-system";

export interface ScreenshotEntry {
  path: string;
  name: string;
  size: number;
  preview: string;
}

interface ScreenshotPickerProps {
  screenshots: readonly ScreenshotEntry[];
  max: number;
  disabled: boolean;
  onPick: () => void;
  onRemove: (index: number) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The bug report's Attach screenshots button and its thumbnail strip. */
export default function ScreenshotPicker({ screenshots, max, disabled, onPick, onRemove }: ScreenshotPickerProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Button icon="photo" onClick={onPick} disabled={disabled || screenshots.length >= max}>
          Attach screenshots
        </Button>
        {screenshots.length > 0 && (
          <span className="text-meta tabular-nums text-ink-muted">
            {screenshots.length} / {max}
          </span>
        )}
      </div>

      {screenshots.length > 0 && (
        <div className="grid grid-cols-5 gap-2">
          {screenshots.map((s, idx) => (
            <Card key={s.path} inset="none" className="group relative min-w-0">
              <img src={s.preview} alt={s.name} className="h-16 w-full object-cover" />
              <div className="border-t border-hairline px-2 py-1 text-center">
                <div className="truncate text-meta text-ink-secondary" title={s.name}>
                  {s.name}
                </div>
                <div className="text-meta tabular-nums text-ink-muted">{formatFileSize(s.size)}</div>
              </div>
              <IconButton
                size="sm"
                tone="secondary"
                icon="close"
                label="Remove"
                onClick={() => onRemove(idx)}
                className="absolute right-1 top-1 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
              />
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
