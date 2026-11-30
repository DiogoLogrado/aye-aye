import { BSON, type Document } from 'mongodb';
import { toJSString } from 'mongodb-query-parser';
import type { ExportFormat } from '../shared/export';

export type { ExportFormat };

export interface ExportWriter {
  extension: 'json' | 'csv';
  /** Text before the first document. */
  start(): string;
  /** Text for one document; `index` is 0 for the first one. */
  document(doc: Document, index: number): string;
  /** Text after the last document. */
  end(count: number): string;
}

/** Byte order mark: lets Excel read accented characters in a CSV as UTF-8. */
const UTF8_BOM = '﻿';

export function exportWriter(format: ExportFormat): ExportWriter {
  if (format.kind === 'csv') return csvWriter(format);

  // indent 0 = the whole document on one line (toJSString indents by default).
  const toText =
    format.style === 'shell'
      ? (doc: Document, indent: number) => toJSString(doc, indent) ?? '{}'
      : (doc: Document, indent: number) => BSON.EJSON.stringify(doc, undefined, indent, { relaxed: true });

  if (format.layout === 'lines') {
    return { extension: 'json', start: () => '', document: (doc) => `${toText(doc, 0)}\n`, end: () => '' };
  }
  return {
    extension: 'json',
    start: () => '[',
    document: (doc, index) => `${index === 0 ? '\n' : ',\n'}${indentLines(toText(doc, 2))}`,
    end: (count) => (count === 0 ? ']\n' : '\n]\n'),
  };
}

const indentLines = (text: string) => text.replace(/^/gm, '  ');

function csvWriter(format: Extract<ExportFormat, { kind: 'csv' }>): ExportWriter {
  const row = (cells: string[]) => `${cells.map((c) => csvQuote(c, format.delimiter)).join(format.delimiter)}\r\n`;
  return {
    extension: 'csv',
    start: () => UTF8_BOM + (format.header ? row(format.fields) : ''),
    document: (doc) => row(format.fields.map((field) => csvCell(valueAt(doc, field), format.nullAs))),
    end: () => '',
  };
}

/** Quotes a cell when it holds the delimiter, a quote or a line break (RFC 4180). */
export function csvQuote(cell: string, delimiter: string): string {
  return cell.includes(delimiter) || /["\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

const isPlainObject = (v: unknown): v is Document =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !('_bsontype' in v);

/**
 * The value at a dotted path. Like MongoDB's dot notation, a path continues into arrays of
 * sub-documents, giving the array of their values (e.g. roles.code → ["admin", "editor"]).
 */
export function valueAt(doc: Document, path: string): unknown {
  let current: unknown = doc;
  for (const key of path.split('.')) {
    if (Array.isArray(current)) {
      current = current.map((item) => (isPlainObject(item) ? item[key] : undefined)).filter((v) => v !== undefined);
    } else if (isPlainObject(current)) {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return current;
}

/** A value as one spreadsheet cell: plain text for simple values, Extended JSON for the rest. */
export function csvCell(value: unknown, nullAs: 'empty' | 'null'): string {
  if (value === undefined) return '';
  if (value === null) return nullAs === 'null' ? 'null' : '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  const bsonType = (value as { _bsontype?: unknown })._bsontype;
  if (bsonType === 'ObjectId') return (value as BSON.ObjectId).toHexString();
  if (bsonType === 'Decimal128' || bsonType === 'Long' || bsonType === 'Int32' || bsonType === 'Double') {
    return String(value);
  }
  return BSON.EJSON.stringify(value as Document, { relaxed: true });
}
