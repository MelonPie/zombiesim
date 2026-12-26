#!/usr/bin/env node
// Regenerate CREDITS.md from client/public/models/credits.json (written by
// scripts/fetch-models.mjs) and client/public/music/credits.json. The CC-BY works carry an attribution obligation
// and the game is public, so this file — and the /credits page that renders the
// same files — is what discharges it.
//
//   node scripts/credits.mjs

import { readFile, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CREDITS_JSON = join(__dirname, '../client/public/models/credits.json');
const MUSIC_JSON = join(__dirname, '../client/public/music/credits.json');
const OUT = join(__dirname, '../CREDITS.md');

const credits = JSON.parse(await readFile(CREDITS_JSON, 'utf8'));
const music = JSON.parse(await readFile(MUSIC_JSON, 'utf8'));
const byElement = new Map();
for (const c of credits) {
  if (!byElement.has(c.element)) byElement.set(c.element, []);
  byElement.get(c.element).push(c);
}

const licences = [...new Set(credits.map((c) => c.licence))].sort();
const lines = [
  '# Credits',
  '',
  'Third-party music and 3D models bundled with ZombieSim, the models listed per element of the',
  '[asset viewer](https://kreppen.skripnik.de/zombiesim/debug) catalog. The same list is served at',
  '`/zombiesim/credits`.',
  '',
  `${credits.length} models, licences in use: ${licences.join(', ')}.`,
  '',
  'CC0 models carry no attribution requirement; they are listed anyway. CC-BY',
  'models **must** keep their attribution — do not remove entries from this file',
  'or from `client/public/models/credits.json` when a model is still shipped.',
  '',
  '## Music',
  '',
  'The tracks of the main menu, from `client/public/music/credits.json`.',
  '',
  '| Title | Creator | Licence | Attribution | Changes |',
  '| --- | --- | --- | --- | --- |',
  ...music.map((t) => `| [${t.title}](${t.source}) | ${t.creator} | [${t.licence}](${t.licenceUrl}) | ${t.attribution} | ${t.changes} |`),
  '',
];

for (const el of [...byElement.keys()].sort()) {
  lines.push(`## ${el}`, '');
  lines.push('| Model | Title | Creator | Licence | Source |');
  lines.push('| --- | --- | --- | --- | --- |');
  // the element's default model (`stock`) heads its section, alternatives follow
  const sorted = byElement.get(el).sort((a, b) =>
    (b.stock ? 1 : 0) - (a.stock ? 1 : 0) || a.file.localeCompare(b.file));
  for (const c of sorted) {
    const creator = c.creatorUrl ? `[${c.creator}](${c.creatorUrl})` : c.creator;
    const source = c.source ? `[link](${c.source})` : '—';
    const file = c.stock ? `\`${c.file}\` (default)` : `\`${c.file}\``;
    lines.push(`| ${file} | ${c.title} | ${creator} | ${c.licence} | ${source} |`);
  }
  lines.push('');
}

lines.push(
  '## Stock models',
  '',
  'The models that shipped before this list existed came from the asset packs in',
  '`source/` (`fps_gun_4k_*` for pistol/rifle/grenade, `poly_mega_survival_tools`',
  'for the tools) plus Mixamo (zombie rig) and KayKit (player/survivor rigs).',
  'Their licence terms were never recorded in this repository — confirm them',
  'before relying on this section.',
  '',
);

await writeFile(OUT, lines.join('\n'));
console.log(`CREDITS.md: ${music.length} tracks, ${credits.length} models across ${byElement.size} elements`);
