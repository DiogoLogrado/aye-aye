/**
 * Export file formats, following Studio 3T's options. Shared by server (writer) and client (dialog).
 * - JSON "MongoDB Shell / Studio 3T": shell syntax that keeps types (ObjectId('…'), ISODate('…')).
 * - JSON "mongoexport": Extended JSON, as mongoexport writes it ({ "$oid": "…" }, { "$date": "…" }).
 * - CSV: chosen fields as columns (nested fields with dots), for spreadsheets.
 */
export type ExportFormat =
  | { kind: 'json'; style: 'shell' | 'mongoexport'; layout: 'array' | 'lines' }
  | { kind: 'csv'; fields: string[]; delimiter: ',' | ';' | '\t' | '|'; header: boolean; nullAs: 'empty' | 'null' };

export type ExportResult =
  | { kind: 'cancelled' }
  | { kind: 'saved'; count: number; fileName: string; durationMs: number };

/** "All matching documents" is refused beyond this many. */
export const EXPORT_MAX_DOCS = 50_000;
