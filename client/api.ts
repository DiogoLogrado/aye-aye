import type { ExportFormat, ExportResult } from '../shared/export';
import type { ViewNode } from '../shared/viewNode';
import type { Workspace } from '../shared/workspace';

export type { ExportFormat, ExportResult, ViewNode };

/** What an export reads: the Builder's filter and sort, or a Raw find command. */
export type ExportQuery = { filter: string; sort: { field: string; direction: 1 | -1 } } | { command: string };

/** The page shown (a find with that skip and limit), or every matching document. */
export type ExportScope = { kind: 'page'; skip: number; limit: number } | { kind: 'all' };

/** A saved query file: its command, and the database it was saved from when the file says. */
export interface SavedQuery {
  name: string;
  path: string;
  db?: string;
  command: string;
}

export type OpenQueryResult = { kind: 'cancelled' } | { kind: 'opened'; query: SavedQuery };

export interface ConnectionInfo {
  id: string;
  name: string;
  hosts: string[];
  favorites: { db: string; collection: string }[];
}

export interface Target {
  connectionId: string;
  db: string;
  collection: string;
}

export interface FieldChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: string;
  after?: string;
}

export type CommandResponse = { durationMs: number } & (
  | {
      kind: 'confirm';
      method: string;
      description: string;
      warnings: string[];
      affected: number;
      requireTyping: boolean;
      confirmToken: string;
    }
  | { kind: 'documents'; method: string; docs: FormattedDocument[]; hasMore: boolean }
  | { kind: 'value'; method: string; tree: ViewNode; text: string }
  | { kind: 'written'; method: string; summary: string; backupId?: string }
);

export interface CollectionInfo {
  name: string;
  type: string;
}

export interface FieldInfo {
  path: string;
  types: string[];
}

export interface FormattedDocument {
  /** Shell-syntax text, used for copy to clipboard. */
  text: string;
  summary: string;
  tree: ViewNode;
  /** Lossless _id for edit/delete; absent when the document has no _id. */
  id?: string;
  /** The _id as plain text for copying: an ObjectId's hex, a string or number as is. */
  idText?: string;
  /** Content fingerprint; the server refuses edits if the document changed since. */
  version: string;
}

export interface FindRequest {
  filter: string;
  sort: { field: string; direction: 1 | -1 };
  limit: number;
  skip: number;
}

export interface FindResult {
  docs: FormattedDocument[];
  hasMore: boolean;
  /** Page size the server used (from the Builder's Show, or the command's .limit()). */
  limit: number;
  durationMs: number;
}

/** Raw mode: a full find command; `skip` is the paging offset on top of any .skip() in it. */
export interface FindCommandRequest {
  command: string;
  skip: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const token = document.querySelector<HTMLMetaElement>('meta[name="aye-aye-token"]')?.content ?? '';

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: { keepalive?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'x-aye-aye-token': token };
  if (body !== undefined) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // Lets a save started while the page closes finish anyway.
      keepalive: options.keepalive,
    });
  } catch {
    throw new ApiError('Aye-aye server is not running.', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

const seg = encodeURIComponent;
const collectionPath = (connectionId: string, db: string, collection: string) =>
  `/connections/${seg(connectionId)}/databases/${seg(db)}/collections/${seg(collection)}`;

export const api = {
  listConnections: () => request<ConnectionInfo[]>('GET', '/connections'),
  addConnection: (name: string, uri: string) => request<ConnectionInfo>('POST', '/connections', { name, uri }),
  removeConnection: (id: string) => request<void>('DELETE', `/connections/${seg(id)}`),
  listDatabases: (id: string) => request<string[]>('GET', `/connections/${seg(id)}/databases`),
  listCollections: (id: string, db: string) =>
    request<CollectionInfo[]>('GET', `/connections/${seg(id)}/databases/${seg(db)}/collections`),
  sampleFields: (id: string, db: string, collection: string) =>
    request<FieldInfo[]>('GET', `${collectionPath(id, db, collection)}/fields`),
  find: (id: string, db: string, collection: string, query: FindRequest | FindCommandRequest) =>
    request<FindResult>('POST', `${collectionPath(id, db, collection)}/find`, query),

  setFavorite: (id: string, db: string, collection: string, favorite: boolean) =>
    request<ConnectionInfo>('PUT', `/connections/${seg(id)}/favorites`, { db, collection, favorite }),
  count: (t: Target, query: { filter: string } | { command: string }) =>
    request<{ count: number; estimated: boolean; durationMs: number }>(
      'POST',
      `${collectionPath(t.connectionId, t.db, t.collection)}/count`,
      query,
    ),
  insertDocument: (t: Target, document: string) =>
    request<{ backupId: string; id: string }>(
      'POST',
      `${collectionPath(t.connectionId, t.db, t.collection)}/documents/insert`,
      { document },
    ),
  replaceDocument: (t: Target, body: { id: string; version: string; document: string; dryRun: boolean }) =>
    request<{ changes: FieldChange[]; backupId?: string }>(
      'POST',
      `${collectionPath(t.connectionId, t.db, t.collection)}/documents/replace`,
      body,
    ),
  deleteDocument: (t: Target, body: { id: string; version: string }) =>
    request<{ backupId: string }>('POST', `${collectionPath(t.connectionId, t.db, t.collection)}/documents/delete`, body),
  runCommand: (t: Target, command: string, confirmToken?: string) =>
    request<CommandResponse>('POST', `${collectionPath(t.connectionId, t.db, t.collection)}/command`, {
      command,
      ...(confirmToken ? { confirmToken } : {}),
    }),
  undo: (backupId: string) => request<{ summary: string }>('POST', `/backups/${seg(backupId)}/undo`),

  /** Asks where to save (native dialog), then writes the file. Resolves when it's done or cancelled. */
  exportDocuments: (t: Target, body: { jobId: string; query: ExportQuery; scope: ExportScope; format: ExportFormat }) =>
    request<ExportResult>('POST', `${collectionPath(t.connectionId, t.db, t.collection)}/export`, body),
  cancelExport: (jobId: string) => request<{ cancelled: boolean }>('POST', `/exports/${seg(jobId)}/cancel`),
  showExportedFile: (jobId: string) => request<void>('POST', `/exports/${seg(jobId)}/show`),

  recentQueries: () => request<{ items: { name: string; path: string }[] }>('GET', '/queries/recent'),
  /** Asks where to save (native dialog, starting in the queries folder). */
  saveQuery: (body: { db: string; collection: string; command: string }) =>
    request<{ kind: 'cancelled' } | { kind: 'saved'; name: string }>('POST', '/queries/save', body),
  /** Asks which file to open (native dialog, starting in the queries folder). */
  openQuery: () => request<OpenQueryResult>('POST', '/queries/open'),
  openRecentQuery: (path: string) => request<OpenQueryResult>('POST', '/queries/open-recent', { path }),
  openQueriesFolder: () => request<void>('POST', '/queries/open-folder'),

  getWorkspace: () => request<{ workspace: Workspace | null }>('GET', '/workspace'),
  saveWorkspace: (workspace: Workspace, keepalive = false) => request<void>('PUT', '/workspace', workspace, { keepalive }),
};

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Unexpected error');
