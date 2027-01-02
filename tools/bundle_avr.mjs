import { build } from 'esbuild';
import { mkdir, readFile, copyFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const dependency = 'node_modules/avr8js';
const license = (await readdir(dependency)).find(name => /^license(\..*)?$/i.test(name));
if (!license) throw new Error('Missing AVR8js LICENSE in ' + dependency);
const licensePath = dependency + '/' + license;
const notice = await readFile(licensePath, 'utf8');
if (!notice.trim()) throw new Error('Empty AVR8js LICENSE at ' + licensePath);
const fixtures = ['blink.hex', 'io.hex'];
for (const name of fixtures) {
  const hex = await readFile('fixtures/avr/' + name, 'utf8');
  if (!hex.trim()) throw new Error('Empty fixture, run npm run build:avr');
}
await mkdir('dist/vendor', { recursive: true });
await copyFile(licensePath, 'dist/vendor/AVR8JS-LICENSE.txt');
await build({
  entryPoints: ['avr8js'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: 'dist/vendor/avr8js.mjs',
  legalComments: 'inline',
  banner: { js: '/*! AVR8js 0.21.1 • MIT\n' + notice + '\n*/' }
});
await mkdir('dist/firmware-fixtures', { recursive: true });
for (const name of fixtures) {
  await copyFile('fixtures/avr/' + name, 'dist/firmware-fixtures/' + name);
}
