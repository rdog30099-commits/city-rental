import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const outRoot = process.env.OUT_DIR ?? 'dist';
const out = `${outRoot}/assets/react`;
rmSync(out, { recursive: true, force: true });
const optimized = process.env.MINIFY !== '0';
mkdirSync(out, { recursive: true });
// Фиксированные имена main.js / ssr-hydrate.js: оболочка ссылается на них, а кеш не мешает обновлению (no-cache + ETag-подобная проверка).
const r = await build({
  entryPoints: { main: 'apps/react/src/main.tsx', 'ssr-hydrate': 'apps/react/src/ssr-hydrate.tsx' },
  bundle: true, format: 'esm', splitting: optimized, outdir: out, minify: optimized, sourcemap: true, target: 'es2022',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, metafile: true, chunkNames: 'chunk-[hash]', logLevel: 'info',
});
let total = 0;
for (const f of readdirSync(out)) if (f.endsWith('.js')) total += readFileSync(join(out, f)).length;
console.log(`react bundle: ${(total / 1024).toFixed(1)} KiB JS`, createHash('sha1').update(String(total)).digest('hex').slice(0, 8));
void renameSync;
