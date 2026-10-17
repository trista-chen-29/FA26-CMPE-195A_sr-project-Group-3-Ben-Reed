import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export type StoragePaths = {
  root: string;
  database: string;
  recordings: string;
  diagnostics: string;
};

export function storagePaths(root: string): StoragePaths {
  return {
    root,
    database: path.join(root, 'catch.sqlite'),
    recordings: path.join(root, 'recordings'),
    diagnostics: path.join(root, 'catch-diagnostics.log'),
  };
}

export async function ensureStoragePaths(paths: StoragePaths): Promise<void> {
  await mkdir(paths.root, { recursive: true });
  await mkdir(paths.recordings, { recursive: true });
}
