// "Later" on the Update ready message: the downloaded version is remembered in a small file and
// installed the next time the app starts, before its window shows anything else.
import fs from 'node:fs';
import path from 'node:path';

const FILE_NAME = 'deferred-update.json';
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/** True when `version` is a plain x.y.z version newer than `current`. */
export function isNewerVersion(version: string, current: string): boolean {
  const a = VERSION.exec(version);
  const b = VERSION.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(a[i]) - Number(b[i]);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

export function rememberDeferredUpdate(dir: string, version: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, FILE_NAME), JSON.stringify({ version }));
}

export function forgetDeferredUpdate(dir: string): void {
  fs.rmSync(path.join(dir, FILE_NAME), { force: true });
}

/**
 * The postponed version to install now, if it's newer than the running one. Otherwise (installed
 * already, or the file is unreadable) the file is removed.
 */
export function deferredUpdateToInstall(dir: string, currentVersion: string): string | undefined {
  let version: unknown;
  try {
    version = (JSON.parse(fs.readFileSync(path.join(dir, FILE_NAME), 'utf8')) as { version?: unknown }).version;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
  }
  if (typeof version === 'string' && isNewerVersion(version, currentVersion)) return version;
  try {
    forgetDeferredUpdate(dir);
  } catch {
    // Read again (and ignored again) at the next start.
  }
  return undefined;
}
