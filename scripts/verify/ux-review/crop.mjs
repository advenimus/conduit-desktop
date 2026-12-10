// Review helper: crops each input and joins them side by side. usage: node crop.mjs out.png x y w h in1.png [in2.png]
import sharp from 'sharp';
const [out, x, y, w, h, ...ins] = process.argv.slice(2);
const parts = await Promise.all(ins.map((f) => sharp(f).extract({ left: +x, top: +y, width: +w, height: +h }).toBuffer()));
await sharp({ create: { width: +w * parts.length + 8 * (parts.length - 1), height: +h, channels: 3, background: '#888' } })
  .composite(parts.map((b, i) => ({ input: b, left: i * (+w + 8), top: 0 }))).png().toFile(out);
