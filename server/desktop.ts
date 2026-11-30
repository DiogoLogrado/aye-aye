/**
 * What the desktop app lets the server do on the user's computer: native file dialogs and opening
 * folders. The desktop app passes these in (electron/main.ts); without them (the terminal entry
 * point), features that save or open files are unavailable.
 *
 * Every file path comes from a dialog the user answered, never from the page.
 */
export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface FileDialogOptions {
  title: string;
  filters: FileFilter[];
  /** Folder to start in. Omitted: the last folder used for this kind of file, else Downloads. */
  defaultDir?: string;
}

export interface DesktopHooks {
  /** Asks where to save a file (Windows asks before overwriting). Null when cancelled. */
  chooseSaveFile(options: FileDialogOptions & { fileName: string }): Promise<string | null>;
  /** Asks which file to open. Null when cancelled. */
  chooseOpenFile(options: FileDialogOptions): Promise<string | null>;
  /** Opens a folder in Explorer, creating it first if needed. */
  openFolder(folder: string): Promise<void>;
  /** Opens Explorer with the file selected. */
  showInFolder(file: string): void;
}

/** Removes characters Windows doesn't allow in file names. */
export function safeFileName(name: string, fallback = 'export'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 120);
  return cleaned === '' ? fallback : cleaned;
}
