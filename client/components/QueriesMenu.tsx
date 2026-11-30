import { FileCode, Folder, FolderOpen, Save } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, errorMessage, type OpenQueryResult, type SavedQuery } from '../api';
import { ContextMenu, type ContextMenuItem, type MenuPosition } from './ContextMenu';
import { useToast } from './feedback';

interface Props {
  /** Saves the active tab's query. */
  onSave: () => void;
  /** Opens a loaded query in a new tab. */
  onOpened: (query: SavedQuery) => void;
}

/** Title bar "Queries" menu: the last used queries, Save, Open… and the queries folder. */
export function QueriesMenu({ onSave, onOpened }: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ position: MenuPosition; recent: { name: string; path: string }[] } | null>(null);
  const notify = useToast();

  const toggle = async () => {
    if (menu) {
      setMenu(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // The list is read when the menu opens, so files moved or deleted since don't show.
    const recent = await api.recentQueries().then((r) => r.items, () => []);
    setMenu({ position: { x: rect.left, y: rect.bottom + 2 }, recent });
  };

  const load = async (open: () => Promise<OpenQueryResult>) => {
    try {
      const result = await open();
      if (result.kind === 'opened') onOpened(result.query);
    } catch (e) {
      notify({ kind: 'error', message: errorMessage(e) });
    }
  };

  const items: ContextMenuItem[] = [
    ...(menu && menu.recent.length > 0
      ? menu.recent.map((q) => ({
          label: q.name,
          title: q.path,
          icon: <FileCode />,
          onSelect: () => void load(() => api.openRecentQuery(q.path)),
        }))
      : [{ label: 'No recent queries', disabled: true, onSelect: () => undefined }]),
    { label: 'Save query…', icon: <Save />, separatorBefore: true, onSelect: onSave },
    { label: 'Open…', icon: <FolderOpen />, onSelect: () => void load(api.openQuery) },
    {
      label: 'Open queries folder',
      icon: <Folder />,
      onSelect: () => void api.openQueriesFolder().catch((e: unknown) => notify({ kind: 'error', message: errorMessage(e) })),
    },
  ];

  return (
    <>
      <button
        ref={buttonRef}
        className={menu ? 'open' : undefined}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={() => void toggle()}
      >
        Queries
      </button>
      {menu && (
        <ContextMenu
          position={menu.position}
          items={items}
          label="Queries"
          anchor={buttonRef.current}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
