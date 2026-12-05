import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = mkdtempSync(resolve(tmpdir(), 'rx-sheets-test-'));
const binary = resolve(scratch, 'myweb');
mkdirSync(resolve(scratch, 'data'));
execFileSync('go', ['build', '-o', binary, '.'], { cwd: resolve(app, '../..'), stdio: 'inherit' });
const server = spawn(binary, ['-web', resolve(app, 'dist'), '-d', resolve(scratch, 'data'), '-home', resolve(scratch, 'home'), '-p', '18490', '-token', 'rx-sheets-test-only', '-no-open', '-no-tui', '-no-upgrade-check', '-other-apps=false'], { stdio: 'inherit' });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.kill(signal));
server.on('exit', (code) => process.exit(code ?? 0));
