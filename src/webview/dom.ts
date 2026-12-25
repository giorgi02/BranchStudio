type Child = Node | string | undefined | false;

/** Creates an element. Text children are always inserted as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children.filter(c => c !== undefined && c !== false) as (Node | string)[]);
  return element;
}

export function svg(tag: string, attributes: Record<string, string | number>): SVGElement {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

export const icon = (name: string, className = '') => h('i', { className: `codicon codicon-${name} ${className}`, ariaHidden: 'true' });

export function iconButton(name: string, title: string, onclick: () => void): HTMLButtonElement {
  return h('button', { className: 'icon-button', title, ariaLabel: title, onclick }, icon(name));
}

export function link(text: string, title: string, onclick: () => void, disabled = false): HTMLButtonElement {
  return h('button', { className: 'link', title, disabled, onclick }, text);
}

/** Calls `move` with the distance dragged from `handle`, and `end` when the drag is over. */
export function draggable(handle: HTMLElement, start: () => (dx: number, dy: number) => void, end: () => void): void {
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const move = start();
    const onMove = (m: PointerEvent) => move(m.clientX - e.clientX, m.clientY - e.clientY);
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('lostpointercapture', () => {
      handle.removeEventListener('pointermove', onMove);
      end();
    }, { once: true });
  });
}

/** Branch name that shortens its folder part first, so the last part stays readable. */
export function branchName(name: string): HTMLElement {
  const slash = name.lastIndexOf('/') + 1;
  return h('span', { className: 'branch-name' },
    slash > 0 && h('span', { className: 'branch-folder' }, name.slice(0, slash)),
    h('span', { className: 'branch-leaf' }, name.slice(slash))
  );
}
