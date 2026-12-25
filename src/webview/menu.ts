import { h } from './dom';

export type MenuItem = { label: string; run: () => void; disabled?: boolean } | 'separator';

let close: (() => void) | undefined;

/** Shows a context menu at a point. Only one menu is open at a time. */
export function showMenu(x: number, y: number, items: MenuItem[]): void {
  close?.();
  const returnFocus = document.activeElement as HTMLElement | null;
  const menu = h('div', { className: 'menu', role: 'menu', tabIndex: -1 });
  for (const item of items) {
    if (item === 'separator') {
      menu.append(h('div', { className: 'menu-separator', role: 'separator' }));
      continue;
    }
    menu.append(h('button', {
      className: 'menu-item', role: 'menuitem', disabled: !!item.disabled,
      onclick: () => {
        close?.();
        item.run();
      }
    }, item.label));
  }

  const buttons = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const focus = (step: number) => {
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[index < 0 ? (step > 0 ? 0 : buttons.length - 1) : (index + step + buttons.length) % buttons.length]?.focus();
  };
  menu.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') focus(1);
    else if (e.key === 'ArrowUp') focus(-1);
    else if (e.key === 'Escape' || e.key === 'Tab') close?.();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  const outside = (e: Event) => {
    if (!menu.contains(e.target as Node)) close?.();
  };
  const dismiss = () => close?.();
  close = () => {
    close = undefined;
    menu.remove();
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('wheel', outside, true);
    window.removeEventListener('blur', dismiss);
    returnFocus?.focus({ preventScroll: true });
  };
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('wheel', outside, true);
  window.addEventListener('blur', dismiss);

  document.body.append(menu);
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
  menu.focus({ preventScroll: true });
}
