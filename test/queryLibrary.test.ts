import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { DesktopHooks, FileDialogOptions } from '../server/desktop';
import { parseQueryFile, QUERY_FILE_LIMITS, QueryLibrary, queryFileText } from '../server/queryLibrary';

describe('query files', () => {
  it('round-trips the command and database', () => {
    const command = 'db.getCollection("users")\n  .find({ email: /@example\\.com$/i })';
    assert.deepEqual(parseQueryFile(queryFileText(command, 'shop')), { db: 'shop', command });
  });

  it('reads Studio 3T style scripts with use <db> and comments', () => {
    const text = '﻿// Users by e-mail domain\r\nuse shop;\r\n\r\ndb.users.find({})\r\n  .limit(5)\r\n';
    assert.deepEqual(parseQueryFile(text), { db: 'shop', command: 'db.users.find({})\n  .limit(5)' });
  });

  it('keeps a file without a database as just the command', () => {
    assert.deepEqual(parseQueryFile('db.users.find({})'), { db: undefined, command: 'db.users.find({})' });
  });

  it('refuses empty and binary files', () => {
    assert.throws(() => parseQueryFile('// only a comment\n'), /no query/);
    assert.throws(() => parseQueryFile('db.\0x'), /not a text file/);
  });
});

describe('QueryLibrary', () => {
  let dir: string;
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aye-aye-queries-'));
  });
  after(() => fs.rm(dir, { recursive: true, force: true }));

  /** Dialogs that answer with the next queued path (null = cancelled) and record what they were asked. */
  const dialogs = () => {
    const answers: (string | null)[] = [];
    const asked: (FileDialogOptions & { fileName?: string })[] = [];
    const opened: string[] = [];
    const hooks: DesktopHooks = {
      chooseSaveFile: async (o) => (asked.push(o), answers.shift() ?? null),
      chooseOpenFile: async (o) => (asked.push(o), answers.shift() ?? null),
      openFolder: async (f) => void opened.push(f),
      showInFolder: () => undefined,
    };
    return { hooks, answers, asked, opened };
  };

  it('saves into the queries folder, opens it again and lists it as recent', async () => {
    const data = path.join(dir, 'a');
    const d = dialogs();
    const library = new QueryLibrary(data, d.hooks);
    const file = path.join(library.folder, 'Users by email.mongodb');
    d.answers.push(file);

    const saved = await library.save('db.users.find({ email: /x/ })', 'shop', 'users');
    assert.deepEqual(saved, { kind: 'saved', name: 'Users by email' });
    assert.equal(d.asked[0]?.defaultDir, library.folder);
    assert.equal(d.asked[0]?.fileName, 'users.mongodb');
    assert.match(await fs.readFile(file, 'utf8'), /^\/\/ Aye-aye query\n\/\/ database: shop\ndb\.users/);

    d.answers.push(file);
    const opened = await library.open();
    assert.deepEqual(opened, {
      kind: 'opened',
      query: { name: 'Users by email', path: file, db: 'shop', command: 'db.users.find({ email: /x/ })' },
    });
    assert.deepEqual(await library.recent(), [{ name: 'Users by email', path: file }]);

    await library.openFolder();
    assert.deepEqual(d.opened, [library.folder]);
  });

  it('shows the newest five existing files, and opens only files on that list', async () => {
    const data = path.join(dir, 'b');
    const d = dialogs();
    const library = new QueryLibrary(data, d.hooks);
    const elsewhere = path.join(dir, 'elsewhere');
    await fs.mkdir(elsewhere, { recursive: true });
    for (let i = 1; i <= 7; i++) {
      const file = path.join(elsewhere, `q${i}.js`);
      await fs.writeFile(file, `db.c${i}.find({})`);
      d.answers.push(file);
      await library.open();
    }
    await fs.rm(path.join(elsewhere, 'q7.js'));
    assert.deepEqual(
      (await library.recent()).map((q) => q.name),
      ['q6', 'q5', 'q4', 'q3', 'q2'].slice(0, QUERY_FILE_LIMITS.recentShown),
    );

    const reopened = await library.openRecent(path.join(elsewhere, 'q3.js'));
    assert.equal(reopened.kind === 'opened' && reopened.query.command, 'db.c3.find({})');
    assert.equal((await library.recent())[0]?.name, 'q3');

    await assert.rejects(library.openRecent(path.join(dir, 'not-listed.js')), /not in the recent list/);
    await assert.rejects(library.openRecent(path.join(elsewhere, 'q7.js')), /moved or deleted/);
  });

  it('does nothing when a dialog is cancelled, and refuses to save an empty query', async () => {
    const d = dialogs();
    const library = new QueryLibrary(path.join(dir, 'c'), d.hooks);
    assert.deepEqual(await library.save('db.users.find()', 'shop', 'users'), { kind: 'cancelled' });
    assert.deepEqual(await library.open(), { kind: 'cancelled' });
    await assert.rejects(library.save('  ', 'shop', 'users'), /no query to save/);
    assert.deepEqual(await library.recent(), []);
  });
});
