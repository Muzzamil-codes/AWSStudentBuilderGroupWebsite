import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const generated = new URL('src/motion/generated/', root);
const assets = new URL('public/motion/', root);
await Promise.all([mkdir(generated, { recursive: true }), mkdir(assets, { recursive: true })]);

async function writeChanged(url, contents) {
  const previous = await readFile(url).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previous?.equals(Buffer.from(contents))) return;
  const temporary = new URL(url.href + '.' + process.pid);
  await writeFile(temporary, contents);
  await rename(temporary, url);
}

async function bundle(name, limit) {
  const { outputFiles, metafile } = await build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: ['src/motion/' + name + '.ts'],
    platform: 'browser',
    format: 'esm',
    target: 'es2020',
    legalComments: 'inline',
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
  });
  // The browser evaluates this module from a blob after its download completes.
  // Relative imports or secondary assets would resolve against the wrong origin.
  const [output] = Object.values(metafile.outputs);
  if (outputFiles.length !== 1 || output.imports.length || !output.exports.includes('mount')) {
    throw new Error(name + ' must be one standalone JavaScript module exporting mount');
  }
  const code = outputFiles[0].contents;
  const gzip = gzipSync(code).byteLength;
  if (gzip > limit) throw new Error(name + ' is ' + gzip + ' gzip bytes, over its ' + limit + ' byte budget');
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 16);
  const filename = name + '.' + hash + '.js';
  await writeChanged(new URL(filename, assets), code);
  console.log(filename + '  ' + gzip + ' bytes gzip');
  return [name, { path: 'motion/' + filename, bytes: code.byteLength, gzip }];
}

const entries = await Promise.all([bundle('light', 70_000), bundle('scene', 250_000)]);
await writeChanged(new URL('assets.json', generated), JSON.stringify(Object.fromEntries(entries), null, 2) + '\n');

// Ship the small controller with the document so it cannot fail independently.
const controller = await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ['src/motion/bootstrap.ts'],
  define: { 'import.meta.env.BASE_URL': JSON.stringify('/') },
  bundle: true, format: 'esm', target: 'es2020', minify: true, write: false,
});
const source = controller.outputFiles[0].text;
if (gzipSync(source).length > 5000) throw new Error('Motion controller exceeds 5 KB');
await writeChanged(new URL('controller.json', generated), JSON.stringify({ source }));
