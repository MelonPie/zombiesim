#!/usr/bin/env node
// Records every fixed line of the game (shared/voicelines.js) that has no recording yet.
//   (cd tools/voice && npm install)        once: the voice model's package, kept out of the game
//   node scripts/voice-lines.mjs [--jobs 4] [--dry] [--prune]
// Writes client/public/voice/<id>.mp3 and manifest.json ({ id: seconds }). --prune removes the
// recordings no line needs any more. The model (Kokoro-82M, Apache-2.0) is downloaded on first use.
import { readFile, writeFile, mkdir, readdir, unlink } from 'fs/promises';
import { existsSync } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { allLines, lineId } from '../shared/voicelines.js';

const run = promisify(execFile), here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '../client/public/voice'), MANIFEST = join(OUT, 'manifest.json');
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };

// ---- a worker: one model, lines from stdin, one answer line each ----
if (process.argv.includes('--worker')) {
  const require = createRequire(join(here, '../tools/voice/'));
  const { KokoroTTS } = await import(require.resolve('kokoro-js'));
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
  let buf = '';
  process.stdin.on('data', async (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const job = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      try {
        const audio = await tts.generate(job.text, { voice: job.voice, speed: 0.97 });
        const wav = join(tmpdir(), `${job.id}.wav`);
        await audio.save(wav);
        // mono MP3 at 48 kbit/s: every browser plays it, a line is a few kilobytes
        await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse,apad=pad_dur=0.12', '-ac', '1', '-b:a', '48k', join(OUT, `${job.id}.mp3`)]);
        await unlink(wav);
        process.stdout.write(`${JSON.stringify({ id: job.id, s: +(audio.audio.length / audio.sampling_rate).toFixed(2) })}\n`);
      } catch (e) { process.stdout.write(`${JSON.stringify({ id: job.id, err: String(e.message || e) })}\n`); }
    }
  });
  await new Promise(() => {});
}

if (!existsSync(join(here, '../tools/voice/node_modules/kokoro-js')) && !process.argv.includes('--dry')) {
  console.error('The voice model is not installed: (cd tools/voice && npm install)');
  process.exit(1);
}
await mkdir(OUT, { recursive: true });
const manifest = existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, 'utf8')) : {};
const lines = allLines().map((l) => ({ ...l, id: lineId(l.voice, l.text) }));
const todo = lines.filter((l) => !manifest[l.id] || !existsSync(join(OUT, `${l.id}.mp3`)));
console.log(`${lines.length} lines, ${lines.length - todo.length} recorded already, ${todo.length} to record`);
if (process.argv.includes('--dry')) { for (const l of todo.slice(0, 40)) console.log(`  ${l.voice.padEnd(11)} ${l.text.slice(0, 90)}`); process.exit(0); }

const save = () => writeFile(MANIFEST, `${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 0)}\n`);
const jobs = Math.max(1, Math.min(+arg('jobs', 4), todo.length));
let next = 0, done = 0, failed = 0;
const t0 = Date.now();
await Promise.all(Array.from({ length: jobs }, () => new Promise((finish) => {
  const w = execFile(process.execPath, [fileURLToPath(import.meta.url), '--worker'], { maxBuffer: 1 << 26 });
  let buf = '';
  const feed = () => { if (next < todo.length) w.stdin.write(`${JSON.stringify(todo[next++])}\n`); else { w.kill(); finish(); } };
  w.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const r = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (r.err) { failed++; console.error(`  failed ${r.id}: ${r.err}`); } else { manifest[r.id] = r.s; done++; }
      if ((done + failed) % 20 === 0) { save(); console.log(`  ${done + failed} of ${todo.length}, ${Math.round((Date.now() - t0) / 1000)} s`); }
      feed();
    }
  });
  w.stderr.on('data', () => {});
  feed();
})));
if (process.argv.includes('--prune')) {
  const keep = new Set(lines.map((l) => l.id));
  for (const id of Object.keys(manifest)) if (!keep.has(id)) delete manifest[id];
  for (const f of await readdir(OUT)) if (f.endsWith('.mp3') && !keep.has(f.slice(0, -4))) await unlink(join(OUT, f));
}
await save();
console.log(`recorded ${done}, failed ${failed}, ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(failed ? 1 : 0);
