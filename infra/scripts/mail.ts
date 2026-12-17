import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getLocalPaths, loadWorkspaceEnv } from '@saithoon/config';

loadWorkspaceEnv();
const path = getLocalPaths().mail;
const names = await readdir(path).catch(() => [] as string[]);
const latest = names
  .filter((name) => name.endsWith('.json'))
  .sort()
  .at(-1);
console.info(
  latest
    ? await readFile(join(path, latest), 'utf8')
    : 'No local email captured yet.',
);
