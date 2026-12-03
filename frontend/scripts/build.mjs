import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const output = new URL('../../dist/', import.meta.url);
await mkdir(output, { recursive: true });
await cp(new URL('index.html', root), new URL('index.html', output));
await cp(new URL('src/', root), new URL('src/', output), { recursive: true });
await cp(new URL('../../docs/', import.meta.url), new URL('docs/', output), { recursive: true });
console.log(`Built: ${fileURLToPath(output)}`);
