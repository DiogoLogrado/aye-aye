import { useEffect, useMemo, useRef, useState } from 'react';
import { EXPORT_MAX_DOCS } from '../../shared/export';
import {
  api,
  errorMessage,
  type ExportFormat,
  type ExportQuery,
  type ExportScope,
  type FieldInfo,
  type Target,
} from '../api';
import { useToast } from './feedback';
import type { TotalCount } from './ResultsView';

interface Props {
  target: Target;
  query: ExportQuery;
  /** The page shown: what "Current page" exports. */
  page: { skip: number; limit: number; shown: number };
  total: TotalCount;
  /** Sampled field paths, offered as CSV columns. */
  fields: FieldInfo[];
  onClose: () => void;
}

type JsonOptions = Extract<ExportFormat, { kind: 'json' }>;
type CsvOptions = Omit<Extract<ExportFormat, { kind: 'csv' }>, 'fields'>;

interface Options {
  kind: 'json' | 'csv';
  json: Omit<JsonOptions, 'kind'>;
  csv: Omit<CsvOptions, 'kind'>;
}

const DEFAULT_OPTIONS: Options = {
  kind: 'json',
  json: { style: 'shell', layout: 'array' },
  csv: { delimiter: ',', header: true, nullAs: 'empty' },
};

const DELIMITERS: { value: CsvOptions['delimiter']; label: string }[] = [
  { value: ',', label: 'Comma ( , )' },
  { value: ';', label: 'Semicolon ( ; )' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe ( | )' },
];

/** Format choices are remembered on this computer (not the chosen fields, which depend on the collection). */
const OPTIONS_KEY = 'aye-aye.exportOptions';

function loadOptions(): Options {
  try {
    const saved = JSON.parse(window.localStorage.getItem(OPTIONS_KEY) ?? 'null') as Partial<Options> | null;
    if (!saved) return DEFAULT_OPTIONS;
    const json = { ...DEFAULT_OPTIONS.json, ...saved.json };
    const csv = { ...DEFAULT_OPTIONS.csv, ...saved.csv };
    return {
      kind: saved.kind === 'csv' ? 'csv' : 'json',
      json: {
        style: json.style === 'mongoexport' ? 'mongoexport' : 'shell',
        layout: json.layout === 'lines' ? 'lines' : 'array',
      },
      csv: {
        delimiter: DELIMITERS.some((d) => d.value === csv.delimiter) ? csv.delimiter : ',',
        header: csv.header !== false,
        nullAs: csv.nullAs === 'null' ? 'null' : 'empty',
      },
    };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

function saveOptions(options: Options): void {
  try {
    window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Only a convenience: the defaults are used next time.
  }
}

/** Fields without sub-fields: the columns a CSV can hold (address.city, not address). */
export function leafPaths(fields: FieldInfo[]): string[] {
  const paths = fields.map((f) => f.path);
  return paths.filter((p) => !paths.some((other) => other.startsWith(`${p}.`)));
}

const formatNumber = (n: number) => n.toLocaleString('en-US');

/** Export like Studio 3T: what (page or all), the format and its options, then a Save dialog. */
export function ExportDialog({ target, query, page, total, fields, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState(loadOptions);
  const knownTotal = total.state === 'known' ? total.count : undefined;
  const tooMany = knownTotal !== undefined && knownTotal > EXPORT_MAX_DOCS;
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const sampled = useMemo(() => leafPaths(fields), [fields]);
  const [columns, setColumns] = useState<string[]>(sampled);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(sampled));
  const [extraField, setExtraField] = useState('');
  const [running, setRunning] = useState<{ jobId: string; cancelling: boolean } | null>(null);
  /** Set by "Cancel export", so a cancelled result closes the dialog instead of offering to try again. */
  const cancelRequested = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const notify = useToast();

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  // The field sample can arrive after the dialog opened.
  useEffect(() => {
    setColumns((current) => (current.length === 0 ? sampled : current));
    setSelected((current) => (current.size === 0 ? new Set(sampled) : current));
  }, [sampled]);

  const update = (patch: Partial<Options>) =>
    setOptions((o) => {
      const next = { ...o, ...patch };
      saveOptions(next);
      return next;
    });

  const toggleField = (field: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });

  const addField = () => {
    const field = extraField.trim();
    if (field === '') return;
    if (!columns.includes(field)) setColumns((c) => [...c, field]);
    setSelected((s) => new Set(s).add(field));
    setExtraField('');
  };

  const format = (): ExportFormat =>
    options.kind === 'json'
      ? { kind: 'json', ...options.json }
      : { kind: 'csv', ...options.csv, fields: columns.filter((c) => selected.has(c)) };

  const run = async () => {
    const chosen = format();
    if (chosen.kind === 'csv' && chosen.fields.length === 0) {
      setError('Pick at least one field for the CSV columns.');
      return;
    }
    const jobId = crypto.randomUUID();
    const exportScope: ExportScope = scope === 'page' ? { kind: 'page', skip: page.skip, limit: page.limit } : { kind: 'all' };
    cancelRequested.current = false;
    setRunning({ jobId, cancelling: false });
    setError(null);
    try {
      const result = await api.exportDocuments(target, { jobId, query, scope: exportScope, format: chosen });
      setRunning(null);
      if (result.kind === 'saved') {
        notify({
          kind: 'success',
          message: `Exported ${formatNumber(result.count)} document${result.count === 1 ? '' : 's'} to ${result.fileName}.`,
          action: { label: 'Show in folder', run: () => api.showExportedFile(jobId).catch(() => undefined) },
        });
        dialogRef.current?.close();
      } else if (cancelRequested.current) {
        notify({ kind: 'info', message: 'Export cancelled. No file was written.' });
        dialogRef.current?.close();
      }
      // Otherwise the Save dialog was closed: stay here, so the export can be tried again.
    } catch (e) {
      setError(errorMessage(e));
      setRunning(null);
    }
  };

  const cancelRunning = () => {
    if (!running) return;
    cancelRequested.current = true;
    setRunning({ ...running, cancelling: true });
    void api.cancelExport(running.jobId).catch(() => undefined);
  };

  const pageLabel =
    page.shown === 0 ? 'Current page (empty)' : `Current page (documents ${formatNumber(page.skip + 1)}–${formatNumber(page.skip + page.shown)})`;
  const allLabel =
    total.state === 'known'
      ? `All matching documents (${total.estimated ? '≈' : ''}${formatNumber(total.count)})`
      : 'All matching documents';

  return (
    <dialog
      ref={dialogRef}
      className="dialog export-dialog"
      onClose={onClose}
      onCancel={(e) => {
        // Esc while exporting would hide the dialog but not stop the export.
        if (running) e.preventDefault();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!running) void run();
        }}
      >
        <h3>Export documents</h3>
        <div className="hint">
          From <code>{`${target.db}.${target.collection}`}</code>, with the tab's current filter and sort.
        </div>

        <fieldset className="export-group" disabled={!!running}>
          <legend>What to export</legend>
          <label className="choice">
            <input type="radio" name="scope" checked={scope === 'page'} onChange={() => setScope('page')} />
            {pageLabel}
          </label>
          <label className="choice">
            <input type="radio" name="scope" checked={scope === 'all'} disabled={tooMany} onChange={() => setScope('all')} />
            {allLabel}
          </label>
          <div className="hint">
            {tooMany
              ? `More than ${formatNumber(EXPORT_MAX_DOCS)} documents match. Narrow the filter to export them all.`
              : `"All" reads every match again, up to ${formatNumber(EXPORT_MAX_DOCS)} documents.`}
          </div>
        </fieldset>

        <fieldset className="export-group" disabled={!!running}>
          <legend>Format</legend>
          <div className="segmented" role="radiogroup" aria-label="Format">
            {(['json', 'csv'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={options.kind === kind}
                className={options.kind === kind ? 'on' : ''}
                onClick={() => update({ kind })}
              >
                {kind.toUpperCase()}
              </button>
            ))}
          </div>

          {options.kind === 'json' ? (
            <div className="export-options">
              <label className="field">
                Style
                <select
                  value={options.json.style}
                  onChange={(e) => update({ json: { ...options.json, style: e.target.value as JsonOptions['style'] } })}
                >
                  <option value="shell">MongoDB Shell / Studio 3T: ObjectId(…), ISODate(…)</option>
                  <option value="mongoexport">mongoexport: Extended JSON, {'{ "$oid": … }'}</option>
                </select>
              </label>
              <label className="field">
                Layout
                <select
                  value={options.json.layout}
                  onChange={(e) => update({ json: { ...options.json, layout: e.target.value as JsonOptions['layout'] } })}
                >
                  <option value="array">One array [ … ] of documents</option>
                  <option value="lines">One document per line</option>
                </select>
              </label>
            </div>
          ) : (
            <div className="export-options">
              <div className="export-row">
                <label className="field">
                  Delimiter
                  <select
                    value={options.csv.delimiter}
                    onChange={(e) => update({ csv: { ...options.csv, delimiter: e.target.value as CsvOptions['delimiter'] } })}
                  >
                    {DELIMITERS.map((d) => (
                      <option key={d.label} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Empty values (null)
                  <select
                    value={options.csv.nullAs}
                    onChange={(e) => update({ csv: { ...options.csv, nullAs: e.target.value as CsvOptions['nullAs'] } })}
                  >
                    <option value="empty">Empty cell</option>
                    <option value="null">The word null</option>
                  </select>
                </label>
              </div>
              <label className="choice">
                <input
                  type="checkbox"
                  checked={options.csv.header}
                  onChange={(e) => update({ csv: { ...options.csv, header: e.target.checked } })}
                />
                First row has the field names
              </label>

              <div className="export-fields-head">
                <span>
                  Columns ({selected.size} of {columns.length})
                </span>
                <span className="spacer" />
                <button type="button" className="btn small" onClick={() => setSelected(new Set(columns))}>
                  All
                </button>
                <button type="button" className="btn small" onClick={() => setSelected(new Set())}>
                  None
                </button>
              </div>
              <div className="export-fields" role="group" aria-label="Columns">
                {columns.length === 0 && <div className="hint">No fields sampled yet. Add the ones you need below.</div>}
                {columns.map((field) => (
                  <label key={field} className="choice">
                    <input type="checkbox" checked={selected.has(field)} onChange={() => toggleField(field)} />
                    <code>{field}</code>
                  </label>
                ))}
              </div>
              <div className="input-row">
                <input
                  value={extraField}
                  placeholder="Add a field, e.g. address.city"
                  aria-label="Add a field"
                  spellCheck={false}
                  onChange={(e) => setExtraField(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addField();
                    }
                  }}
                />
                <button type="button" className="btn" onClick={addField}>
                  Add
                </button>
              </div>
              <div className="hint">Columns come from a sample of the collection. Arrays and sub-documents are written as JSON.</div>
            </div>
          )}
        </fieldset>

        {error && <div className="error">{error}</div>}

        <div className="dialog-actions">
          {running ? (
            <>
              <span className="hint spacer">
                {running.cancelling ? 'Cancelling…' : 'Choose where to save. The export runs right after.'}
              </span>
              <button type="button" className="btn" onClick={cancelRunning} disabled={running.cancelling}>
                Cancel export
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
                Cancel
              </button>
              <button type="submit" className="btn primary">
                Export…
              </button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
