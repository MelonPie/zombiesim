// The commit this server runs: written into the image by scripts/deploy.sh, asked of git where there is a clone.
import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
function find() {
  try { return readFileSync(join(ROOT, 'COMMIT'), 'utf8').trim(); } catch { /* not deployed */ }
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return 'unknown'; }
}
export const COMMIT = find();
