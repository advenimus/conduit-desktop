import { describe, expect, it } from 'vitest';
import { IMAGE_DATA_MAX, imagesOfToolContent, keptImage } from '../chat-images.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUg==';

describe('the pictures a tool result carries', () => {
  it('reads a picture in the Claude shape and in the MCP shape Codex passes on', () => {
    expect(imagesOfToolContent([
      { type: 'text', text: '{"width":1024}' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: PNG } },
      { type: 'image', data: PNG, mimeType: 'image/png' },
    ])).toEqual([
      { kind: 'image', mediaType: 'image/jpeg', data: PNG },
      { kind: 'image', mediaType: 'image/png', data: PNG },
    ]);
  });

  it('takes every picture type a provider sends and nothing else', () => {
    for (const mediaType of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(keptImage({ kind: 'image', mediaType, data: PNG })).toEqual({ kind: 'image', mediaType, data: PNG });
    }
    expect(keptImage({ kind: 'image', mediaType: 'image/svg+xml', data: PNG })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'text/html', data: PNG })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: ['image/png'], data: PNG })).toBeNull();
  });

  it('skips a picture whose data is not base64 or is too large to keep', () => {
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: 'not base64!' })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: '' })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: 'abc' })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: `${PNG}\n${PNG}` })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: '!!!!AAAA' })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: 'AAAA<b>!' })).toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: 'A'.repeat(IMAGE_DATA_MAX) })).not.toBeNull();
    expect(keptImage({ kind: 'image', mediaType: 'image/png', data: 'A'.repeat(IMAGE_DATA_MAX + 4) })).toBeNull();
  });

  it('keeps a removed picture as removed, with only the reasons it may have', () => {
    expect(keptImage({ kind: 'removed', reason: 'expired' })).toEqual({ kind: 'removed', reason: 'expired' });
    expect(keptImage({ kind: 'removed', reason: 'gone', extra: 'x' })).toEqual({ kind: 'removed', reason: 'gone' });
    expect(keptImage({ kind: 'removed', reason: 'other' })).toBeNull();
    expect(keptImage({ kind: 'removed', reason: ['gone'] })).toBeNull();
  });

  it('finds no pictures in text-only or odd content', () => {
    expect(imagesOfToolContent('plain text')).toEqual([]);
    expect(imagesOfToolContent(null)).toEqual([]);
    expect(imagesOfToolContent([null, 'x', { type: 'image' }, { type: 'image', source: { type: 'url', url: 'x', media_type: 'image/png', data: PNG } }])).toEqual([]);
    expect(keptImage(null)).toBeNull();
    expect(keptImage([])).toBeNull();
  });
});
