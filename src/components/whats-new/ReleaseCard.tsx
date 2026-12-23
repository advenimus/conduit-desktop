import { useState, type CSSProperties, type ReactNode } from 'react';
import { getMediaUrl } from './useReleaseNotes';
import type { ReleaseEntry } from '../../types/whats-new';
import { Button, Spinner, cx } from "../ui";
import { useResolvedMode } from "../onboarding/useResolvedMode";

const LINK = "text-link underline underline-offset-2 transition-colors hover:text-link-hover";

/**
 * Parse inline markdown: `**bold**`, `[label](conduit://settings/tab)` for
 * in-app navigation, and `[label](https://…)` for external links that open
 * in the default browser.
 */
function renderHighlightText(text: string): ReactNode {
  const pattern = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(((?:conduit:\/\/settings\/|https?:\/\/)[^)]+)\)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      parts.push(<strong key={key++} className="font-semibold text-ink">{match[1]}</strong>);
    } else {
      const label = match[2];
      const href = match[3];
      if (href.startsWith('conduit://settings/')) {
        const tab = href.slice('conduit://settings/'.length);
        parts.push(
          <button
            key={key++}
            type="button"
            className={LINK}
            onClick={() => {
              document.dispatchEvent(
                new CustomEvent("conduit:settings", { detail: { tab } })
              );
            }}
          >
            {label}
          </button>
        );
      } else {
        parts.push(
          <a key={key++} href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
            {label}
          </a>
        );
      }
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex === 0) return text;
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

interface ReleaseCardProps {
  release: ReleaseEntry;
  direction: 'left' | 'right';
  isAnimating: boolean;
  onClose: () => void;
}

/** One release of the What's New carousel: the capture and title on the left, the highlights as a plain list on the right. */
export default function ReleaseCard({ release, direction, isAnimating, onClose }: ReleaseCardProps) {
  const mode = useResolvedMode();
  const [gifLoaded, setGifLoaded] = useState<Record<string, boolean>>({});
  const [gifError, setGifError] = useState<Record<string, boolean>>({});
  const mediaUrl = getMediaUrl(release, mode);

  const slideStyle: CSSProperties = {
    transform: isAnimating ? `translateX(${direction === 'right' ? '-8px' : '8px'})` : 'translateX(0)',
    opacity: isAnimating ? 0 : 1,
    transition: 'transform 200ms ease-out, opacity 200ms ease-out',
  };

  return (
    <div className="grid min-h-120 grid-cols-[minmax(0,11fr)_minmax(0,9fr)] gap-10 px-8 pb-8 pt-2">
      <div className="flex flex-col justify-center gap-6" style={slideStyle}>
        {release.hasMedia && !gifError[mediaUrl] && (
          <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg border border-card-border bg-well">
            {!gifLoaded[mediaUrl] && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Spinner size={16} className="text-ink-muted" />
              </div>
            )}
            <img
              key={mediaUrl}
              src={mediaUrl}
              alt={`${release.title} demo`}
              className={cx('h-full w-full object-cover transition-opacity duration-200', gifLoaded[mediaUrl] ? 'opacity-100' : 'opacity-0')}
              onLoad={() => setGifLoaded((prev) => ({ ...prev, [mediaUrl]: true }))}
              onError={() => setGifError((prev) => ({ ...prev, [mediaUrl]: true }))}
            />
          </div>
        )}
        <div>
          <h3 className="text-title font-semibold text-ink">{release.title}</h3>
          <p className="mt-2 text-body text-ink-secondary">{release.summary}</p>
        </div>
      </div>

      <div className="flex min-h-0 flex-col">
        <div className="flex min-h-0 flex-1 flex-col" style={slideStyle}>
          <p className="mb-3 shrink-0 text-meta text-ink-muted">
            v{release.version}
            {release.date && <> &middot; {release.date}</>}
          </p>
          <ul className="max-h-90 flex-1 list-disc space-y-2 overflow-y-auto pl-4 pr-2 text-body text-ink-secondary marker:text-ink-muted">
            {release.highlights.map((h, i) => (
              <li key={i}>{renderHighlightText(h.text)}</li>
            ))}
          </ul>
        </div>

        <div className="flex shrink-0 items-center justify-end pt-6">
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
