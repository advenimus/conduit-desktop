// The whole film run with a simulator: side chats, the pairing (desktop and phone recorded), the main
// story at the computer, Take over, then the phone's part, each shot started and stopped on the steps
// LaunchFilmUITests (iOS repo) writes. Runs as one film-host scene: `default(t, { udid, kind, out })`.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import mainStory from './scene-main.mjs';
import { deskDuringPhone, listStills, pairingCode, pairingQr, sideChats, takeOver } from './film-scenes.mjs';

const BUNDLE = 'com.conduitapp.ios';
const SIM_TAIL_MS = 25_000;
const SIMCTL = execFileSync('xcrun', ['-f', 'simctl']).toString().trim();

function simctl(...args) {
  return execFileSync('xcrun', ['simctl', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
}

/** simctl's own H.264 recording of the simulator screen. */
function startSimRecording(udid, file) {
  // simctl itself, not through xcrun: SIGINT must reach the recorder so it writes the whole file.
  const child = spawn(SIMCTL, ['io', udid, 'recordVideo', '--codec=h264', '--force', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  const rec = { child, file, wallStart: null, raw: file };
  const started = new Promise((resolve) => {
    const onData = (b) => {
      if (/Recording started/i.test(String(b)) && rec.wallStart === null) {
        rec.wallStart = Date.now() / 1000;
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    setTimeout(() => {
      rec.wallStart ??= Date.now() / 1000;
      resolve();
    }, 5000);
  });
  rec.ready = started;
  rec.stop = () => new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGINT');
  });
  return rec;
}

/** Cuts one shot out of the simctl recording: H.264 yuv420p, even sides, 60 fps, a still last frame held to the
 *  shot's end; `rotate` turns a sideways iPad landscape upright. */
function cutSimVideo(raw, out, { from, keepS, rotate = null }) {
  const vf = [rotate === 'ccw' ? 'transpose=2' : rotate === 'cw' ? 'transpose=1' : null, 'scale=trunc(iw/2)*2:trunc(ih/2)*2', 'fps=60', 'tpad=stop_mode=clone:stop_duration=30', 'format=yuv420p'].filter(Boolean).join(',');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-noautorotate', '-ss', from.toFixed(2), '-i', raw, '-t', keepS.toFixed(2), '-vf', vf, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14',
    '-metadata:s:v:0', 'rotate=0', '-movflags', '+faststart', '-an', out]);
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', out]).toString());
  return { file: path.basename(out), width: j.streams[0].width, height: j.streams[0].height, duration: Math.round(Number(j.format.duration) * 10) / 10 };
}

function hostIdOf(qr) {
  const hex = Buffer.from(qr.split(':')[1], 'base64url').subarray(16, 32).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export default async function filmWithPhone(t, { udid, kind, out, lockScreen = kind === 'iphone', desk = true }) {
  fs.mkdirSync(out, { recursive: true });
  const report = { kind, desk: {}, phone: {} };
  const save = () => fs.writeFileSync(path.join(out, `report-${kind}.json`), JSON.stringify(report, null, 2));
  const dir = t.dir;
  const f = (n) => path.join(dir, n);
  const sideways = kind === 'ipad' ? 'ccw' : null;

  report.side = await sideChats(t);
  const deskOut = desk ? out : path.join(out, `alt-${kind}`);
  fs.mkdirSync(deskOut, { recursive: true });
  const qr = await pairingQr(t, deskOut);
  report.desk.pairingQr = { video: qr.video, still: qr.still };
  save();

  t.writeWhole('handoff.json', JSON.stringify({
    qr: qr.qr, email: t.user.email, secret: t.user.password,
    phoneCodeFile: f('phone-code'), faceFile: f('face'), stepFile: f('step'), dir,
    chatTitle: 'Disk is almost full', doneText: 'Kept the live', lockScreen,
  }));
  t.log(`handoff written for the ${kind}`);
  simctl('spawn', udid, 'notifyutil', '-s', 'com.apple.BiometricKit.enrollmentChanged', '1');
  simctl('spawn', udid, 'notifyutil', '-p', 'com.apple.BiometricKit.enrollmentChanged');

  let lastStep = null;
  let deskRec = null;
  let pairingDesk = null;
  let question3 = null;
  // One simctl recording for the whole phone part, cut into shots afterwards by wall time: simctl allows
  // one recording at a time, and its encoder can run seconds behind, so it stops well after the last shot.
  let session = null;
  const shots = [];
  const startPhone = async (name) => {
    if (!session) {
      session = startSimRecording(udid, path.join(out, `.${kind}-session.raw.mp4`));
      await session.ready;
    }
    shots.push({ name, start: Date.now() / 1000, end: null });
  };
  const stopPhone = async () => {
    const open = shots.find((x) => x.end === null);
    if (open) open.end = Date.now() / 1000;
  };
  const finishPhone = async () => {
    await stopPhone();
    if (!session) return;
    await new Promise((res) => setTimeout(res, SIM_TAIL_MS));
    await session.stop();
    for (const shot of shots) {
      const from = Math.max(0, shot.start - session.wallStart - 0.5);
      const keep = shot.end - shot.start + 2.5;
      report.phone[shot.name] = { ...cutSimVideo(session.raw, path.join(out, `${kind}-${shot.name}.mp4`), { from, keepS: keep, rotate: shot.name === 'pairing' ? null : sideways }), startsAtWall: shot.start - 0.5 };
      save();
    }
    if (!process.env.FILM_KEEP_RAW) fs.rmSync(session.raw, { force: true });
  };

  for (;;) {
    if (fs.existsSync(f('face'))) {
      try { simctl('spawn', udid, 'notifyutil', '-p', 'com.apple.BiometricKit_Sim.pearl.match'); } catch {}
    }
    const step = fs.existsSync(f('step')) ? fs.readFileSync(f('step'), 'utf8').trim() : null;
    if (step && step !== lastStep) {
      lastStep = step;
      t.log(`${kind} says ${step}`);
      if (step === 'pairing-use') {
        await startPhone('pairing');
        pairingDesk = { done: pairingCode(t, deskOut, { phoneCode: async () => (fs.existsSync(f('phone-code')) ? fs.readFileSync(f('phone-code'), 'utf8').replace(/\D/g, '') || null : null) }) };
      } else if (step === 'pairing-done') {
        const p = await pairingDesk.done;
        await stopPhone();
        report.desk.pairingCode = { video: await p.finish(), stills: p.stills };
        save();
      } else if (step === 'paired') {
        const main = await mainStory(t, { out: deskOut });
        question3 = main.question3;
        report.desk.main = main;
        save();
        report.desk.takeover = await takeOver(t, deskOut);
        save();
        report.desk.list = await listStills(t, deskOut);
        save();
        t.writeWhole('ready-phone', '');
      } else if (step === 'lock-start') {
        await startPhone('lock-notification');
        t.writeWhole('lock-rec', '');
      } else if (step === 'locked') {
        const { apnsNotification } = await import('../../../appwrite/src/api/push/notification.ts');
        const { payload } = apnsNotification({ kind: 'needs', hostId: hostIdOf(qr.qr), requestId: question3, badge: 1 }, Math.floor(Date.now() / 1000));
        fs.writeFileSync(f('push.json'), JSON.stringify(payload));
        simctl('push', udid, BUNDLE, f('push.json'));
        report.phone.push = { at: Date.now() / 1000, payload };
        t.writeWhole('pushed', '');
      } else if (step === 'lock-done') {
        await stopPhone();
      } else if (step === 'faceid-start') {
        await startPhone('faceid');
      } else if (step === 'faceid-done') {
        await stopPhone();
      } else if (step === 'approve-start') {
        await startPhone('approve');
        deskRec = await deskDuringPhone(t, deskOut);
      } else if (step === 'approve-done') {
        await stopPhone();
        report.desk.phoneAnswers = await deskRec.stop();
        save();
      } else if (step === 'finished') {
        break;
      }
    }
    if (fs.existsSync(f('stop'))) break;
    await t.sleep(300);
  }
  await finishPhone();
  if (fs.existsSync(f('phone-events.jsonl'))) {
    report.phone.events = fs.readFileSync(f('phone-events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  }
  report.diverged = t.standIns.claude.state().diverged;
  save();
  return report;
}
