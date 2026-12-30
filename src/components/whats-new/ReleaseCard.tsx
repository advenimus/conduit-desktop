import { useState, type CSSProperties, type ReactNode } from 'react';
import { getMediaUrl } from './useReleaseNotes';
import ReleaseCapture from './ReleaseCapture';
import type { ReleaseEntry } from '../../types/whats-new';
import { Button, Card, DialogBody, DialogFooter, Spinner, TextLink, cx } from "@conduit/design-system";
import { useResolvedMode } from "../onboarding/useResolvedMode";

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
      parts.push(<strong key={key++} className="font-medium text-ink">{match[1]}</strong>);
    } else {
      const label = match[2];
      const href = match[3];
      if (href.startsWith('conduit://settings/')) {
        const tab = href.slice('conduit://settings/'.length);
        parts.push(
          <TextLink
            key={key++}
            onClick={() => {
              document.dispatchEvent(
                new CustomEvent("conduit:settings", { detail: { tab } })
              );
            }}
          >
            {label}
          </TextLink>
        );
      } else {
        parts.push(
          <TextLink key={key++} href={href}>
            {label}
          </TextLink>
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
  /** The slide from one version to the next. */
  slideStyle: CSSProperties;
  onClose: () => void;
}

/** One release of the What's New carousel: the capture and title on the left, the highlights as a plain list on the right. */
export default function ReleaseCard({ release, slideStyle, onClose }: ReleaseCardProps) {
  const mode = useResolvedMode();
  const [gifLoaded, setGifLoaded] = useState<Record<string, boolean>>({});
  const [gifError, setGifError] = useState<Record<string, boolean>>({});
  const mediaUrl = getMediaUrl(release, mode);

  const hasMedia = release.hasMedia && !gifError[mediaUrl];

  return (
    <>
      {/* The same height and lines for every version, so the pager stays under the pointer. A body of its own for each starts it at its top. */}
      <div className="flex h-102.5 min-h-0 flex-col border-y border-hairline">
        <DialogBody key={release.version} divided>
          {/* Without a capture the title and the version share a baseline. */}
          <div className={cx("grid grid-cols-[minmax(0,11fr)_minmax(0,9fr)] gap-8", hasMedia ? "items-start" : "items-baseline")}>
            <div className="sticky top-0 flex flex-col gap-5" style={slideStyle}>
              {hasMedia && (
                <Card inset="none" className="relative aspect-video w-full shrink-0">
                  {!gifLoaded[mediaUrl] && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Spinner size={16} className="text-ink-muted" />
                    </div>
                  )}
                  <ReleaseCapture
                    key={mediaUrl}
                    src={mediaUrl}
                    alt={`${release.title} demo`}
                    className={cx("h-full w-full object-cover transition-opacity duration-(--c-motion-slide)", gifLoaded[mediaUrl] ? "opacity-100" : "opacity-0")}
                    onLoad={() => setGifLoaded((prev) => ({ ...prev, [mediaUrl]: true }))}
                    onError={() => setGifError((prev) => ({ ...prev, [mediaUrl]: true }))}
                  />
                </Card>
              )}
              <div>
                <h3 className="text-title font-semibold text-ink">{release.title}</h3>
                <p className="mt-2 text-body text-ink-secondary">{release.summary}</p>
              </div>
            </div>

            <div style={slideStyle}>
              <p className="mb-3 text-meta text-ink-muted">
                v{release.version}
                {release.date && <> &middot; {release.date}</>}
              </p>
              <ul className="list-disc space-y-2 pl-4 text-body text-ink-secondary marker:text-ink-muted">
                {release.highlights.map((h, i) => (
                  <li key={i}>{renderHighlightText(h.text)}</li>
                ))}
              </ul>
            </div>
          </div>
        </DialogBody>
      </div>
      <DialogFooter divided>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}
