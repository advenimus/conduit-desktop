/** Encodes a whole RGBA screen as a PNG or JPEG screenshot with sharp, scaled down to a width limit. */

import sharp from 'sharp';

export type ImageFormat = { type: 'png' } | { type: 'jpeg'; quality: number };

export interface EncodedImage {
  buffer: Buffer;
  width: number;
  height: number;
}

export async function encodeRgba(
  rgba: Buffer,
  width: number,
  height: number,
  format: ImageFormat,
  maxWidth?: number,
): Promise<EncodedImage> {
  let outputWidth = width;
  let outputHeight = height;
  let img = sharp(rgba, { raw: { width, height, channels: 4 } });

  if (maxWidth && width > maxWidth) {
    outputWidth = maxWidth;
    outputHeight = Math.round(height * (maxWidth / width));
    img = img.resize({ width: maxWidth, withoutEnlargement: true });
  }

  const buffer = format.type === 'png'
    ? await img.png().toBuffer()
    : await img.jpeg({ quality: format.quality }).toBuffer();
  return { buffer, width: outputWidth, height: outputHeight };
}
