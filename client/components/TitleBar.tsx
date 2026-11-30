import type { SavedQuery } from '../api';
import { Logo } from './Logo';
import { QueriesMenu } from './QueriesMenu';

type MenuName = 'file' | 'edit' | 'view' | 'help';

/** Exposed by the desktop app's preload script; absent in a normal browser. */
interface DesktopBridge {
  openMenu(name: MenuName, x: number, y: number): void;
}

declare global {
  interface Window {
    ayeAyeDesktop?: DesktopBridge;
  }
}

export const desktopBridge: DesktopBridge | undefined = window.ayeAyeDesktop;

const MENUS: { id: MenuName; label: string }[] = [
  { id: 'file', label: 'File' },
  { id: 'edit', label: 'Edit' },
  { id: 'view', label: 'View' },
  { id: 'help', label: 'Help' },
];

interface Props {
  bridge: DesktopBridge;
  onSaveQuery: () => void;
  onQueryOpened: (query: SavedQuery) => void;
}

/**
 * Desktop app title bar: logo, name, the native menus and the Queries menu, with left padding so
 * nothing sits in a rounded screen corner. Windows draws min/max/close on the right (titleBarOverlay).
 * The bar itself drags the window; the buttons don't.
 */
export function TitleBar({ bridge, onSaveQuery, onQueryOpened }: Props) {
  return (
    <header className="titlebar">
      <Logo className="titlebar-logo" />
      <span className="titlebar-title">Aye-aye</span>
      <nav className="titlebar-menu" aria-label="Application menu">
        {MENUS.map((menu) => (
          <button
            key={menu.id}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              bridge.openMenu(menu.id, rect.left, rect.bottom);
            }}
          >
            {menu.label}
          </button>
        ))}
        <QueriesMenu onSave={onSaveQuery} onOpened={onQueryOpened} />
      </nav>
    </header>
  );
}
