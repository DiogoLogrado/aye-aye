import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { Collection, Document, Sort } from 'mongodb';
import { QUERY_LIMITS } from './config';
import { safeFileName, type DesktopHooks } from './desktop';
import { UserFacingError } from './errors';
import { EXPORT_MAX_DOCS, type ExportResult } from '../shared/export';
import { exportWriter, type ExportFormat } from './exportFormat';

export type { ExportResult };

export const EXPORT_LIMITS = {
  /** "All matching documents" is refused beyond this, like bulk writes. */
  maxDocs: EXPORT_MAX_DOCS,
  /**
   * Server time the export query may use in total (all batches). Longer than a normal read's
   * 15 s because it reads up to 50,000 documents, but it only runs when the user asks for it.
   */
  maxTimeMS: 60_000,
  batchSize: 500,
  /** Finished exports remembered for "Show in folder". */
  rememberedFiles: 20,
} as const;

export type GetCollection = (connectionId: string, db: string, collection: string) => Promise<Collection>;

export interface ExportTarget {
  connectionId: string;
  db: string;
  collection: string;
}

export interface ExportQuery {
  filter: Document;
  sort?: Sort;
  projection?: Document;
  skip: number;
  /** Omitted: all matching documents, refused beyond EXPORT_LIMITS.maxDocs. */
  limit?: number;
}

/**
 * Writes query results to a file the user picks. The file is written under a temporary name
 * and renamed when complete, so a cancelled or failed export never leaves a partial file behind.
 */
export class ExportService {
  private readonly running = new Map<string, AbortController>();
  private readonly finished = new Map<string, string>();

  constructor(
    private readonly getCollection: GetCollection,
    private readonly desktop: DesktopHooks,
  ) {}

  async run(jobId: string, target: ExportTarget, query: ExportQuery, format: ExportFormat): Promise<ExportResult> {
    if (this.running.has(jobId) || this.finished.has(jobId)) throw new UserFacingError('This export already ran.', 409);
    const abort = new AbortController();
    this.running.set(jobId, abort);
    try {
      const coll = await this.getCollection(target.connectionId, target.db, target.collection);
      if (query.limit === undefined) await this.checkSize(coll, query.filter);
      if (abort.signal.aborted) return { kind: 'cancelled' };

      const writer = exportWriter(format);
      const file = await this.desktop.chooseSaveFile({
        title: 'Export documents',
        fileName: `${safeFileName(target.collection)}.${writer.extension}`,
        filters:
          writer.extension === 'json'
            ? [{ name: 'JSON', extensions: ['json'] }]
            : [{ name: 'CSV (comma or other delimiter)', extensions: ['csv'] }],
      });
      if (file === null || abort.signal.aborted) return { kind: 'cancelled' };

      const started = performance.now();
      const count = await this.write(coll, query, writer, file, abort.signal);
      if (count === null) return { kind: 'cancelled' };
      this.remember(jobId, file);
      return { kind: 'saved', count, fileName: path.basename(file), durationMs: Math.round(performance.now() - started) };
    } finally {
      this.running.delete(jobId);
    }
  }

  /** Stops a running export. False when there is none with this id (already finished). */
  cancel(jobId: string): boolean {
    const abort = this.running.get(jobId);
    abort?.abort();
    return abort !== undefined;
  }

  /** Opens Explorer on a file this session exported. */
  showInFolder(jobId: string): void {
    const file = this.finished.get(jobId);
    if (!file) throw new UserFacingError('That export is no longer known. Look in the folder you saved it to.', 404);
    this.desktop.showInFolder(file);
  }

  /** Counts at most one more than the limit: enough to refuse oversized exports without a full count. */
  private async checkSize(coll: Collection, filter: Document): Promise<void> {
    const max = EXPORT_LIMITS.maxDocs;
    const count = await coll.countDocuments(filter, { limit: max + 1, maxTimeMS: QUERY_LIMITS.maxTimeMS });
    if (count > max) {
      throw new UserFacingError(
        `This query matches more than ${max.toLocaleString('en-US')} documents. Narrow the filter, or export the current page.`,
      );
    }
  }

  /** Streams the results into the file. Returns the number of documents, or null when cancelled. */
  private async write(
    coll: Collection,
    query: ExportQuery,
    writer: ReturnType<typeof exportWriter>,
    file: string,
    signal: AbortSignal,
  ): Promise<number | null> {
    const temp = `${file}.${randomBytes(4).toString('hex')}.part`;
    const out = fs.createWriteStream(temp, { encoding: 'utf8' });
    const cursor = coll.find(query.filter, {
      ...(query.sort ? { sort: query.sort } : {}),
      ...(query.projection ? { projection: query.projection } : {}),
      skip: query.skip,
      limit: Math.min(query.limit ?? EXPORT_LIMITS.maxDocs, EXPORT_LIMITS.maxDocs),
      batchSize: EXPORT_LIMITS.batchSize,
      maxTimeMS: EXPORT_LIMITS.maxTimeMS,
    });
    const put = async (text: string) => {
      if (text !== '' && !out.write(text)) await once(out, 'drain', { signal });
    };

    let count = 0;
    let completed = false;
    try {
      await put(writer.start());
      for await (const doc of cursor) {
        if (signal.aborted) break;
        await put(writer.document(doc, count));
        count++;
      }
      if (signal.aborted) return null;
      await put(writer.end(count));
      out.end();
      await once(out, 'finish');
      await fs.promises.rename(temp, file);
      completed = true;
      return count;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      await cursor.close().catch(() => undefined);
      if (!completed) {
        // Windows can't delete a file that's still open, so wait for the handle to close.
        if (!out.closed) {
          const closed = once(out, 'close').catch(() => undefined);
          out.destroy();
          await closed;
        }
        await fs.promises.rm(temp, { force: true }).catch(() => undefined);
      }
    }
  }

  private remember(jobId: string, file: string): void {
    this.finished.set(jobId, file);
    while (this.finished.size > EXPORT_LIMITS.rememberedFiles) {
      const oldest = this.finished.keys().next().value;
      if (oldest === undefined) break;
      this.finished.delete(oldest);
    }
  }
}
