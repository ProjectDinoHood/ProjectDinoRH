import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const bundleDirectory = new URL('../apps/web/dist/', import.meta.url);
const serverOnlyMarkers = [
  'DATABASE_URL',
  'PRIMARY_RPC_URL',
  'SECONDARY_RPC_URL',
  'PRIVATE_KEY',
  'SIGNING_KEY'
];

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? listFiles(path) : Promise.resolve([path]);
    })
  );
  return files.flat();
}

const files = await listFiles(bundleDirectory.pathname);
const violations: string[] = [];

for (const file of files) {
  const content = await readFile(file, 'utf8');
  for (const marker of serverOnlyMarkers) {
    if (content.includes(marker)) {
      violations.push(`${file}: ${marker}`);
    }
  }
}

if (violations.length > 0) {
  throw new Error(
    `Server-only markers found in client bundle:\n${violations.join('\n')}`
  );
}

process.stdout.write(
  'Client bundle contains no server-only configuration markers.\n'
);
