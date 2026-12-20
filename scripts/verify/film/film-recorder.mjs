// Recordings of the main window for the launch film: Chromium's screencast of the page at the device's
// full pixel size, each frame kept with its time, then laid out on a steady 30 fps clock and encoded as
// H.264 (yuv420p). No pointer is drawn: clicks are logged with their place and time for the editor.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FPS = 30;

export async function startRecording(d, dir, { width, height }) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await d.page.context().newCDPSession(d.page);
  const frames = [];
  const marks = [];
  const t0 = Date.now();
  let seq = 0;
  cdp.on('Page.screencastFrame', (f) => {
    const file = path.join(dir, `${String(++seq).padStart(6, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ t: f.metadata.timestamp * 1000 - t0, file });
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 96, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  // A still page sends no frames; a tiny repaint makes the first one come at once.
  await d.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return {
    now: () => (Date.now() - t0) / 1000,
    /** Notes a moment (seconds from the start) for the README. */
    mark(label, extra = {}) {
      const at = Math.round(((Date.now() - t0) / 1000) * 10) / 10;
      marks.push({ at, label, ...extra });
      return at;
    },
    marks,
    /** Stops and writes `out` (an MP4); trims to start at the first frame. Returns {duration, marks}. */
    async stop(out, { tailS = 0.5 } = {}) {
      const end = Date.now() - t0;
      await cdp.send('Page.stopScreencast').catch(() => {});
      await cdp.detach().catch(() => {});
      if (frames.length === 0) throw new Error('film: the screencast gave no frames');
      const start = frames[0].t;
      const list = frames.map((f, i) => {
        const next = i + 1 < frames.length ? frames[i + 1].t : end + tailS * 1000;
        return `file '${f.file}'\nduration ${Math.max(0.001, (next - f.t) / 1000).toFixed(4)}`;
      });
      const listFile = path.join(dir, 'frames.txt');
      fs.writeFileSync(listFile, `${list.join('\n')}\nfile '${frames.at(-1).file}'\n`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
        '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`, '-pix_fmt', 'yuv420p', '-color_range', 'tv',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14',
        '-tune', 'stillimage', '-movflags', '+faststart', out]);
      const offset = start / 1000;
      const shifted = marks.map((m) => ({ ...m, at: Math.round((m.at - offset) * 10) / 10 }));
      fs.rmSync(dir, { recursive: true, force: true });
      return { duration: Math.round(((end + tailS * 1000 - start) / 1000) * 10) / 10, marks: shifted };
    },
  };
}
