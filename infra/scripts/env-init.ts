import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(new URL('../../.env', import.meta.url));
const example = readFileSync(
  new URL('../../.env.example', import.meta.url),
  'utf8',
);
let contents = (
  existsSync(path) ? readFileSync(path, 'utf8') : example
).replaceAll('\r\n', '\n');
for (const line of example.split(/\r?\n/)) {
  const key = /^([A-Z_]+)=/.exec(line)?.[1];
  if (key && !new RegExp(`^${key}=`, 'm').test(contents))
    contents += `\n${line}`;
}
if (/^AUTH_SECRET=(REPLACE_.*|)$/m.test(contents)) {
  contents = contents.replace(
    /^AUTH_SECRET=.*$/m,
    `AUTH_SECRET=${randomBytes(48).toString('base64url')}`,
  );
}
writeFileSync(path, `${contents.trimEnd()}\n`, { mode: 0o600 });
console.info(
  'Local .env prepared. Existing settings preserved; secret not printed.',
);
