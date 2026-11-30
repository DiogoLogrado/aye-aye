import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ObjectId, type Collection, type Document } from 'mongodb';
import type { DesktopHooks } from '../server/desktop';
import { safeFileName } from '../server/desktop';
import { csvCell, csvQuote, exportWriter, valueAt, type ExportFormat } from '../server/exportFormat';
import { EXPORT_LIMITS, ExportService } from '../server/exportService';

const ID = new ObjectId('65a1b2c3d4e5f60718293a4b');
const ADA = { _id: ID, name: 'Ada', joined: new Date('2024-01-01T00:00:00Z'), address: { city: 'London' }, tags: ['a', 'b'] };

const render = (format: ExportFormat, docs: Document[]) => {
  const w = exportWriter(format);
  return w.start() + docs.map((d, i) => w.document(d, i)).join('') + w.end(docs.length);
};

describe('export formats', () => {
  it('writes shell-style JSON that keeps types, as an array or one document per line', () => {
    const array = render({ kind: 'json', style: 'shell', layout: 'array' }, [ADA, { _id: 2 }]);
    assert.match(array, /^\[\n  \{\n    _id: ObjectId\('65a1b2c3d4e5f60718293a4b'\),/);
    assert.match(array, /joined: ISODate\('2024-01-01T00:00:00.000Z'\)/);
    assert.match(array, /\},\n  \{\n    _id: 2\n  \}\n\]\n$/);
    const lines = render({ kind: 'json', style: 'shell', layout: 'lines' }, [ADA, { _id: 2 }]).trimEnd().split('\n');
    assert.equal(lines.length, 2);
  });

  it('writes mongoexport-style Extended JSON', () => {
    const text = render({ kind: 'json', style: 'mongoexport', layout: 'lines' }, [ADA]);
    const parsed = JSON.parse(text);
    assert.deepEqual(parsed._id, { $oid: '65a1b2c3d4e5f60718293a4b' });
    assert.deepEqual(parsed.joined, { $date: '2024-01-01T00:00:00Z' });
  });

  it('writes an empty array when nothing matches', () => {
    assert.equal(render({ kind: 'json', style: 'shell', layout: 'array' }, []), '[]\n');
  });

  it('writes CSV with a BOM, header, dotted columns and quoting', () => {
    const format: ExportFormat = { kind: 'csv', fields: ['_id', 'name', 'address.city', 'tags', 'missing'], delimiter: ',', header: true, nullAs: 'empty' };
    const text = render(format, [ADA, { _id: 3, name: 'Lovelace, "Ada"', address: null }]);
    assert.ok(text.startsWith('﻿_id,name,address.city,tags,missing\r\n'));
    const rows = text.slice(1).split('\r\n');
    assert.equal(rows[1], '65a1b2c3d4e5f60718293a4b,Ada,London,"[""a"",""b""]",');
    assert.equal(rows[2], '3,"Lovelace, ""Ada""",,,');
  });

  it('writes null as empty or as null, and leaves out the header on request', () => {
    const format: ExportFormat = { kind: 'csv', fields: ['a'], delimiter: ';', header: false, nullAs: 'null' };
    assert.equal(render(format, [{ a: null }, {}]), '﻿null\r\n\r\n');
  });

  it('formats cells and follows paths into arrays of sub-documents', () => {
    assert.equal(csvCell(ID, 'empty'), '65a1b2c3d4e5f60718293a4b');
    assert.equal(csvCell(new Date('2024-01-01T00:00:00Z'), 'empty'), '2024-01-01T00:00:00.000Z');
    assert.equal(csvCell({ a: 1 }, 'empty'), '{"a":1}');
    assert.deepEqual(valueAt({ roles: [{ code: 'x' }, { code: 'y' }, 'z'] }, 'roles.code'), ['x', 'y']);
    assert.equal(valueAt({ a: 'text' }, 'a.b'), undefined);
    assert.equal(csvQuote('a;b', ';'), '"a;b"');
    assert.equal(csvQuote('a;b', ','), 'a;b');
    assert.equal(csvQuote('line\nbreak', ','), '"line\nbreak"');
  });

  it('makes collection names safe as file names', () => {
    assert.equal(safeFileName('orders:2024/eu'), 'orders_2024_eu');
    assert.equal(safeFileName('...'), 'export');
  });
});

/** Just enough of a driver Collection for ExportService: countDocuments and a find cursor. */
function fakeCollection(docs: Document[], matching = docs.length) {
  const calls: { find?: Document; closed: boolean } = { closed: false };
  const coll = {
    countDocuments: async (_filter: Document, options: { limit?: number }) => Math.min(matching, options.limit ?? matching),
    find: (_filter: Document, options: Document) => {
      calls.find = options;
      const slice = docs.slice(options.skip ?? 0, (options.skip ?? 0) + (options.limit ?? docs.length));
      return {
        async *[Symbol.asyncIterator]() {
          for (const doc of slice) {
            await new Promise((resolve) => setImmediate(resolve));
            yield doc;
          }
        },
        close: async () => {
          calls.closed = true;
        },
      };
    },
  };
  return { coll: coll as unknown as Collection, calls };
}

describe('ExportService', () => {
  let dir: string;
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aye-aye-export-'));
  });
  after(() => fs.rm(dir, { recursive: true, force: true }));

  const hooks = (file: string | null, onSave?: () => void): DesktopHooks & { shown: string[] } => {
    const shown: string[] = [];
    return {
      shown,
      chooseSaveFile: async () => {
        onSave?.();
        return file;
      },
      chooseOpenFile: async () => null,
      openFolder: async () => undefined,
      showInFolder: (f) => shown.push(f),
    };
  };
  const target = { connectionId: 'c', db: 'shop', collection: 'users' };
  const json: ExportFormat = { kind: 'json', style: 'mongoexport', layout: 'lines' };

  it('saves every document, with bounded batches and time, and can show the file afterwards', async () => {
    const file = path.join(dir, 'users.json');
    const { coll, calls } = fakeCollection([{ _id: 1 }, { _id: 2 }, { _id: 3 }]);
    const desktop = hooks(file);
    const service = new ExportService(async () => coll, desktop);
    const result = await service.run('job-1', target, { filter: {}, skip: 0 }, json);
    assert.deepEqual({ ...result, durationMs: 0 }, { kind: 'saved', count: 3, fileName: 'users.json', durationMs: 0 });
    assert.equal(await fs.readFile(file, 'utf8'), '{"_id":1}\n{"_id":2}\n{"_id":3}\n');
    assert.equal(calls.find?.maxTimeMS, EXPORT_LIMITS.maxTimeMS);
    assert.equal(calls.find?.batchSize, EXPORT_LIMITS.batchSize);
    assert.equal(calls.find?.limit, EXPORT_LIMITS.maxDocs);
    assert.ok(calls.closed);
    service.showInFolder('job-1');
    assert.deepEqual(desktop.shown, [file]);
    assert.deepEqual((await fs.readdir(dir)).filter((f) => f.endsWith('.part')), []);
  });

  it('exports only the page when given a limit, without counting', async () => {
    const file = path.join(dir, 'page.json');
    const { coll } = fakeCollection([{ _id: 1 }, { _id: 2 }, { _id: 3 }], EXPORT_LIMITS.maxDocs + 10);
    const service = new ExportService(async () => coll, hooks(file));
    const result = await service.run('job-2', target, { filter: {}, skip: 1, limit: 1 }, json);
    assert.equal(result.kind === 'saved' && result.count, 1);
    assert.equal(await fs.readFile(file, 'utf8'), '{"_id":2}\n');
  });

  it('refuses "all" beyond the limit before asking where to save', async () => {
    let asked = false;
    const { coll } = fakeCollection([], EXPORT_LIMITS.maxDocs + 1);
    const service = new ExportService(async () => coll, hooks(path.join(dir, 'big.json'), () => (asked = true)));
    await assert.rejects(service.run('job-3', target, { filter: {}, skip: 0 }, json), /more than 50,000 documents/);
    assert.equal(asked, false);
  });

  it('does nothing when the Save dialog is cancelled', async () => {
    const { coll, calls } = fakeCollection([{ _id: 1 }]);
    const service = new ExportService(async () => coll, hooks(null));
    assert.deepEqual(await service.run('job-4', target, { filter: {}, skip: 0 }, json), { kind: 'cancelled' });
    assert.equal(calls.find, undefined);
  });

  it('stops on cancel and leaves no file behind', async () => {
    const file = path.join(dir, 'cancelled.json');
    const docs = Array.from({ length: 200 }, (_, i) => ({ _id: i }));
    const { coll, calls } = fakeCollection(docs);
    let service: ExportService;
    const desktop = hooks(file, () => setImmediate(() => setImmediate(() => service.cancel('job-5'))));
    service = new ExportService(async () => coll, desktop);
    assert.deepEqual(await service.run('job-5', target, { filter: {}, skip: 0 }, json), { kind: 'cancelled' });
    assert.ok(calls.closed);
    const left = await fs.readdir(dir);
    assert.ok(!left.some((f) => f.startsWith('cancelled.json')), left.join(', '));
    assert.equal(service.cancel('job-5'), false);
  });
});
