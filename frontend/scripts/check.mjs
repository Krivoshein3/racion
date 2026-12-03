import { readdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
let count = 0;
for (const dir of ['src/', 'scripts/', 'tests/']) {
  for (const file of await readdir(new URL('../' + dir, import.meta.url))) {
    if (!/\.(m?js)$/.test(file)) continue;
    const path = fileURLToPath(new URL('../' + dir + file, import.meta.url));
    execFileSync(process.execPath, ['--check', path], { stdio: 'inherit' });
    const source = await readFile(path, 'utf8');
    if (/\beval\s*\(|\bnew Function\s*\(|debugger\s*;/.test(source)) throw Error(`Unsafe/debug code: ${file}`);
    if (source.split('\n').some(line => /[\t ]+$/.test(line))) throw Error(`Trailing whitespace: ${file}`);
    count++;
  }
}
console.log(`Checked ${count} JavaScript files`);
