import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { DesktopHooks, FileFilter } from './desktop';
import { safeFileName } from './desktop';
import { UserFacingError } from './errors';

export const QUERY_FILE_LIMITS = {
  /** Same as the longest command the server accepts, plus room for the header. */
  maxBytes: 110_000,
  /** Shown in the Queries menu. */
  recentShown: 5,
  /** Kept in the list, so files that were moved or deleted don't empty the menu. */
  recentKept: 20,
} as const;

/**
 * Saved queries are plain text files: a comment header, then the Raw command. `.mongodb` is what
 * MongoDB's VS Code extension uses; unlike `.js`, double-clicking it doesn't run it on Windows.
 */
export const QUERY_EXTENSION = 'mongodb';
const SAVE_FILTERS: FileFilter[] = [{ name: 'Aye-aye query', extensions: [QUERY_EXTENSION] }];
const OPEN_FILTERS: FileFilter[] = [
  { name: 'Queries (*.mongodb, *.js, *.txt)', extensions: [QUERY_EXTENSION, 'js', 'txt'] },
  { name: 'All files', extensions: ['*'] },
];

export interface SavedQuery {
  /** File name without extension. */
  name: string;
  path: string;
  /** Database the query was saved from, when the file says. */
  db?: string;
  command: string;
}

export type SaveResult = { kind: 'cancelled' } | { kind: 'saved'; name: string };
export type OpenResult = { kind: 'cancelled' } | { kind: 'opened'; query: SavedQuery };

/** The file's text: a header naming the database, then the command. */
export function queryFileText(command: string, db: string): string {
  return `// Aye-aye query\n// database: ${db.replace(/[\r\n]/g, '')}\n${command.trim()}\n`;
}

/**
 * Reads a query file: leading comment lines (and a Studio 3T style `use <db>` line) are the header,
 * the rest is the command. The database comes from `// database: x` or `use x`.
 */
export function parseQueryFile(text: string): { db?: string; command: string } {
  if (text.includes('\0')) throw new UserFacingError('This file is not a text file.');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let db: string | undefined;
  let start = 0;
  for (; start < lines.length; start++) {
    const line = lines[start]!.trim();
    const dbComment = /^\/\/\s*database:\s*(\S+)\s*$/i.exec(line);
    const use = /^use\s+([^\s;]+)\s*;?$/.exec(line);
    if (dbComment || use) db = (dbComment ?? use)![1];
    else if (line !== '' && !line.startsWith('//')) break;
  }
  const command = lines.slice(start).join('\n').trim();
  if (command === '') throw new UserFacingError('This file has no query in it.');
  return { db, command };
}

const recentFile = z.object({
  version: z.literal(1),
  items: z.array(z.object({ path: z.string().min(1).max(1000) })).max(QUERY_FILE_LIMITS.recentKept),
});

/**
 * Saved queries: files in the queries folder (or wherever the user saves or opens them), plus the
 * list of recently used ones. Every path comes from a file dialog or from that list, never from the page.
 */
export class QueryLibrary {
  readonly folder: string;
  private readonly recentPath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly desktop: DesktopHooks,
  ) {
    this.folder = path.join(dataDir, 'queries');
    this.recentPath = path.join(dataDir, 'recent-queries.json');
  }

  /** The last used queries whose files still exist, newest first. */
  async recent(): Promise<{ name: string; path: string }[]> {
    const shown: { name: string; path: string }[] = [];
    for (const file of await this.readRecent()) {
      if (shown.length >= QUERY_FILE_LIMITS.recentShown) break;
      if (await fs.stat(file).then((s) => s.isFile(), () => false)) shown.push({ name: nameOf(file), path: file });
    }
    return shown;
  }

  async save(command: string, db: string, suggestedName: string): Promise<SaveResult> {
    if (command.trim() === '') throw new UserFacingError('There is no query to save. Type one or build it first.');
    await fs.mkdir(this.folder, { recursive: true });
    const file = await this.desktop.chooseSaveFile({
      title: 'Save query',
      fileName: `${safeFileName(suggestedName, 'query')}.${QUERY_EXTENSION}`,
      filters: SAVE_FILTERS,
      defaultDir: this.folder,
    });
    if (file === null) return { kind: 'cancelled' };
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, queryFileText(command, db), 'utf8');
    await fs.rename(tmp, file);
    await this.touch(file);
    return { kind: 'saved', name: nameOf(file) };
  }

  /** Asks for a file, starting in the queries folder (any folder can be browsed). */
  async open(): Promise<OpenResult> {
    const file = await this.desktop.chooseOpenFile({ title: 'Open query', filters: OPEN_FILTERS, defaultDir: this.folder });
    if (file === null) return { kind: 'cancelled' };
    return { kind: 'opened', query: await this.read(file) };
  }

  /** Opens one of the recent queries. Only paths on that list are accepted. */
  async openRecent(file: string): Promise<OpenResult> {
    const known = (await this.readRecent()).find((p) => p === file);
    if (!known) throw new UserFacingError('That query is not in the recent list any more.', 404);
    return { kind: 'opened', query: await this.read(known) };
  }

  openFolder(): Promise<void> {
    return this.desktop.openFolder(this.folder);
  }

  private async read(file: string): Promise<SavedQuery> {
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      throw new UserFacingError(`${path.basename(file)} was moved or deleted.`, 404);
    }
    if (!stat.isFile()) throw new UserFacingError('That is not a file.');
    if (stat.size > QUERY_FILE_LIMITS.maxBytes) throw new UserFacingError('This file is too big to be a query.');
    const { db, command } = parseQueryFile(await fs.readFile(file, 'utf8'));
    await this.touch(file);
    return { name: nameOf(file), path: file, ...(db ? { db } : {}), command };
  }

  private async readRecent(): Promise<string[]> {
    await this.writeQueue;
    try {
      return recentFile.parse(JSON.parse(await fs.readFile(this.recentPath, 'utf8'))).items.map((i) => i.path);
    } catch {
      return []; // missing or unreadable: start a new list
    }
  }

  /** Moves a file to the top of the recent list. */
  private async touch(file: string): Promise<void> {
    const items = [file, ...(await this.readRecent()).filter((p) => p.toLowerCase() !== file.toLowerCase())].slice(
      0,
      QUERY_FILE_LIMITS.recentKept,
    );
    const run = this.writeQueue.then(async () => {
      await fs.mkdir(path.dirname(this.recentPath), { recursive: true });
      const tmp = `${this.recentPath}.${process.pid}.tmp`;
      await fs.writeFile(tmp, `${JSON.stringify({ version: 1, items: items.map((p) => ({ path: p })) })}\n`, 'utf8');
      await fs.rename(tmp, this.recentPath);
    });
    this.writeQueue = run.catch(() => undefined);
    await run;
  }
}

const nameOf = (file: string) => path.basename(file).replace(/\.[^.]+$/, '');
