/** The pairing QR code as a picture, drawn in the main process so the window gets an image only. */

import { encode, renderSVG } from 'uqr';

const OPTIONS = { ecc: 'M', border: 2 } as const;

export function qrMatrix(text: string): boolean[][] {
  return encode(text, OPTIONS).data;
}

export function qrSvg(text: string): string {
  return renderSVG(text, { ...OPTIONS, whiteColor: '#ffffff', blackColor: '#000000' });
}
