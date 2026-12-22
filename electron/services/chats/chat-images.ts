// The pictures a tool result carries, checked before the chat shows or saves them: only the picture
// types a provider sends, as plain base64 of a bounded size. Claude sends a tool's picture as an
// image block with a base64 source; Codex passes on the MCP content, an image with data and mimeType.

import type { ChatEvent, ChatImage, ImageMediaType } from './chat-events.js';

/** Base64 characters of one picture; far above the screenshots Conduit's tools return. */
export const IMAGE_DATA_MAX = 16 * 1024 * 1024;

const MEDIA_TYPES: Record<ImageMediaType, true> = { 'image/png': true, 'image/jpeg': true, 'image/gif': true, 'image/webp': true };
const REASONS: Record<Extract<ChatImage, { kind: 'removed' }>['reason'], true> = { expired: true, gone: true };
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** A picture without its data: what it is, or why it is gone. */
export type ImageName = { readonly kind: 'image'; readonly mediaType: ImageMediaType } | Extract<ChatImage, { kind: 'removed' }>;

type Raw = Record<string, unknown>;
const record = (v: unknown): Raw | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);

export function imageMediaType(raw: unknown): ImageMediaType | null {
  return typeof raw === 'string' && Object.hasOwn(MEDIA_TYPES, raw) ? (raw as ImageMediaType) : null;
}

function picture(rawType: unknown, data: unknown): ChatImage | null {
  const mediaType = imageMediaType(rawType);
  if (mediaType === null) return null;
  if (typeof data !== 'string' || data.length > IMAGE_DATA_MAX || data.length % 4 !== 0 || !BASE64.test(data)) return null;
  return { kind: 'image', mediaType, data };
}

/** The picture as the chat keeps it; null when it is not one. */
export function keptImage(raw: unknown): ChatImage | null {
  const image = record(raw);
  if (image?.kind === 'image') return picture(image.mediaType, image.data);
  if (image?.kind === 'removed' && typeof image.reason === 'string' && Object.hasOwn(REASONS, image.reason)) {
    return { kind: 'removed', reason: image.reason as 'expired' | 'gone' };
  }
  return null;
}

/** The picture named without its data; one that is not a picture is gone. */
export function imageName(raw: unknown): ImageName {
  const image = keptImage(raw);
  if (image?.kind === 'image') return { kind: 'image', mediaType: image.mediaType };
  return image ?? { kind: 'removed', reason: 'gone' };
}

function contentImage(raw: unknown): ChatImage | null {
  const block = record(raw);
  if (block?.type !== 'image') return null;
  const source = record(block.source);
  if (source) return source.type === 'base64' ? picture(source.media_type, source.data) : null;
  return picture(block.mimeType, block.data);
}

type ToolResult = Extract<ChatEvent, { type: 'tool_result' }>;

/** The tool result with the pictures in its content, if it has any. */
export function withImages(result: ToolResult, content: unknown): ToolResult {
  const images = imagesOfToolContent(content);
  return images.length > 0 ? { ...result, images } : result;
}

/** The pictures in a tool result's content blocks, in order. */
export function imagesOfToolContent(content: unknown): ChatImage[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) => contentImage(block) ?? []);
}
