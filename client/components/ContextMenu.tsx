import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Tooltip, e.g. why the item is disabled. */
  title?: string;
  danger?: boolean;
  /** Draws a divider above this item. */
  separatorBefore?: boolean;
}

export interface MenuPosition {
  x: number;
  y: number;
}

/** Gap kept between the menu and the window edges. */
const EDGE_MARGIN = 4;

/**
 * Where to open a menu for a contextmenu event. Menus opened from the keyboard (Shift+F10 or the
 * Menu key) have no pointer position, so they open near the element instead.
 */
export function menuPosition(e: MouseEvent<HTMLElement>): MenuPosition {
  if (e.clientX === 0 && e.clientY === 0) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: rect.left + 16, y: rect.top + 16 };
  }
  return { x: e.clientX, y: e.clientY };
}

interface Props {
  position: MenuPosition;
  items: ContextMenuItem[];
  /** Accessible name of the menu. */
  label: string;
  onClose: () => void;
  /** The button that opened the menu: pressing it isn't a click "elsewhere", so it can toggle the menu itself. */
  anchor?: HTMLElement | null;
}

/**
 * A right-click menu at the pointer. It stays inside the window, closes on Escape, a click
 * elsewhere, scrolling or leaving the window, and supports arrow keys like a native menu.
 */
export function ContextMenu({ position, items, label, onClose, anchor }: Props) {
  const ref = useRef<HTMLUListElement>(null);
  const [placed, setPlaced] = useState(position);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  /** Focus to give back when the menu is dismissed from the keyboard. */
  const previousFocus = useRef<Element | null>(null);

  const enabledItems = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];

  // Measured before paint: flip left or up when the menu would leave the window.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const fit = (start: number, size: number, limit: number) =>
      start + size <= limit - EDGE_MARGIN ? start : Math.max(EDGE_MARGIN, start - size);
    setPlaced({ x: fit(position.x, width, window.innerWidth), y: fit(position.y, height, window.innerHeight) });
    previousFocus.current ??= document.activeElement;
    enabledItems()[0]?.focus();
  }, [position]);

  useEffect(() => {
    const close = () => onCloseRef.current();
    const closeIfOutside = (e: Event) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !(e.type === 'pointerdown' && anchor?.contains(target))) close();
    };
    document.addEventListener('pointerdown', closeIfOutside, true);
    document.addEventListener('scroll', closeIfOutside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside, true);
      document.removeEventListener('scroll', closeIfOutside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [anchor]);

  const dismissFromKeyboard = () => {
    onClose();
    if (previousFocus.current instanceof HTMLElement) previousFocus.current.focus();
  };

  const moveFocus = (step: 1 | -1 | 'first' | 'last') => {
    const buttons = enabledItems();
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      step === 'first' ? 0 : step === 'last' ? buttons.length - 1 : (current + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return createPortal(
    <ul
      ref={ref}
      role="menu"
      aria-label={label}
      className="context-menu"
      style={{ left: placed.x, top: placed.y }}
      onContextMenu={(e) => {
        // React events bubble out of portals, so this would otherwise reach the element that opened the menu.
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        const keys: Record<string, () => void> = {
          ArrowDown: () => moveFocus(1),
          ArrowUp: () => moveFocus(-1),
          Home: () => moveFocus('first'),
          End: () => moveFocus('last'),
          Escape: dismissFromKeyboard,
          Tab: dismissFromKeyboard,
        };
        const action = keys[e.key];
        if (!action) return;
        e.preventDefault();
        action();
      }}
    >
      {items.map((item, index) => (
        <Fragment key={`${index}-${item.label}`}>
          {item.separatorBefore && <li role="separator" className="context-menu-separator" />}
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className={item.danger ? 'danger' : undefined}
              disabled={item.disabled}
              title={item.title}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {item.icon}
              <span className="context-menu-label">{item.label}</span>
            </button>
          </li>
        </Fragment>
      ))}
    </ul>,
    document.body,
  );
}
