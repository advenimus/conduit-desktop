/**
 * Cuts the helper's stdout into its messages: [type:u32-LE][length:u32-LE][payload]. The pipe cuts
 * them anywhere, and a picture comes in hundreds of pieces, so each payload is gathered once, in
 * memory of its own that whoever gets it may keep.
 */

const HEADER_BYTES = 8;
/** The largest desktop the helper asks for, each way (DISP_MAX_SIZE in the helper's disp.c). */
const MAX_DESKTOP_SIZE = 8192;
/** The picture of the largest desktop: x, y, width and height, then 4 bytes a pixel. */
export const MAX_MESSAGE_BYTES = 8 + MAX_DESKTOP_SIZE * MAX_DESKTOP_SIZE * 4;

export class HelperMessageReader {
  private readonly header = Buffer.alloc(HEADER_BYTES);
  private headerFilled = 0;
  private payload: Buffer | null = null;
  private payloadFilled = 0;
  private lost = false;

  /** onLost: a length the helper never sends, so the place in its stream is lost; nothing is read after it. */
  constructor(
    private readonly onMessage: (type: number, payload: Buffer) => void,
    private readonly onLost: (type: number, length: number) => void,
  ) {}

  read(chunk: Buffer): void {
    let at = 0;
    while (at < chunk.length && !this.lost) {
      if (this.payload) {
        const copied = chunk.copy(this.payload, this.payloadFilled, at);
        this.payloadFilled += copied;
        at += copied;
        if (this.payloadFilled === this.payload.length) this.finish(this.payload);
      } else {
        const copied = chunk.copy(this.header, this.headerFilled, at);
        this.headerFilled += copied;
        at += copied;
        if (this.headerFilled === HEADER_BYTES) this.startPayload();
      }
    }
  }

  private startPayload(): void {
    this.headerFilled = 0;
    const type = this.header.readUInt32LE(0);
    const length = this.header.readUInt32LE(4);
    if (length > MAX_MESSAGE_BYTES) {
      this.lost = true;
      this.onLost(type, length);
      return;
    }
    // Slow means not from Node's shared pool: sending a view to a window sends all the memory under it.
    const payload = Buffer.allocUnsafeSlow(length);
    if (length === 0) {
      this.onMessage(type, payload);
      return;
    }
    this.payload = payload;
    this.payloadFilled = 0;
  }

  private finish(payload: Buffer): void {
    this.payload = null;
    this.onMessage(this.header.readUInt32LE(0), payload);
  }
}
