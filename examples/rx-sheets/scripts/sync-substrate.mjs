// Build the shared PUBLIC lean entry with its own webpack configuration and
// loaders. Only the output belongs to this app; the substrate checkout is read-only.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(process.env.RX_SUBSTRATE_ROOT || resolve(app, '../../../../rx-substrate'));
const target = resolve(app, 'vendor/rx-substrate');
const require = createRequire(resolve(source, 'package.json'));
const webpack = require('webpack');
const { default: shared } = await import(pathToFileURL(resolve(source, 'webpack.substrate.js')));
await mkdir(target, { recursive: true });
const config = {
  ...shared, mode: 'production', devtool: false, cache: false,
  context: source, entry: resolve(source, 'src/substrateLean.js'),
  output: { ...shared.output, path: target, filename: 'RxSubstrate.js', clean: false },
  optimization: { ...shared.optimization, minimize: true },
};
await new Promise((resolveBuild, reject) => {
  const compiler = webpack(config);
  compiler.run((error, stats) => compiler.close((closeError) => {
    if (error || closeError) return reject(error || closeError);
    if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
    console.log(stats.toString({ all: false, timings: true, errors: true, warnings: true }));
    resolveBuild();
  }));
});
const bundle = await readFile(resolve(target, 'RxSubstrate.js'));
let revision = null;
try { revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim(); } catch { /* source archive */ }
await writeFile(resolve(target, 'provenance.json'), JSON.stringify({
  package: '@reflexiv/rx-substrate', source: 'https://github.com/reflexdata/rx-substrate',
  revision, sha256: createHash('sha256').update(bundle).digest('hex'),
  entry: 'src/substrateLean.js', license: 'BSD-3-Clause',
  notices: (await readdir(target)).filter((name) => name.endsWith('.LICENSE.txt')),
}, null, 2) + '\n');
console.log('Built the shared rx-substrate lean entry into vendor/rx-substrate.');
