import type { FilterScope, ToWebview } from '../shared/protocol';
import { act, app, savePrefs, send, setView } from './app';
import { Details } from './details';
import { branchName, h, icon, iconButton, link } from './dom';
import { History } from './history';

const history = new History();
const details = new Details();

// --- Toolbar --------------------------------------------------------------------

const toggle = (name: string, title: string, isOn: () => boolean, change: (on: boolean) => void) => {
  const button = iconButton(name, title, () => change(!isOn()));
  return { button, update: () => {
    button.classList.toggle('on', isOn());
    button.ariaPressed = String(isOn());
  } };
};
const badgeToggle = (name: string, title: string, pref: 'showLocal' | 'showRemote' | 'showTags') =>
  toggle(name, title, () => app.prefs[pref] !== false, on => {
    savePrefs({ [pref]: on });
    updateToolbar();
    history.update();
  });
const toggles = [
  toggle('list-tree', 'Show all branches', () => app.view.all, all => setView({ all })),
  toggle('git-commit', 'Show first parent only', () => app.view.firstParent, firstParent => {
    savePrefs({ firstParent });
    setView({ firstParent });
  }),
  toggle('calendar', 'Order by date', () => app.view.dateOrder, dateOrder => {
    savePrefs({ dateOrder });
    setView({ dateOrder });
  }),
  badgeToggle('git-branch', 'Show local branch names', 'showLocal'),
  badgeToggle('cloud', 'Show remote branch names', 'showRemote'),
  badgeToggle('tag', 'Show tags', 'showTags')
];
const updateToolbar = () => toggles.forEach(t => t.update());

const filterInput = h('input', { type: 'text', placeholder: 'Filter History', ariaLabel: 'Filter history' });
const filterScope = h('select', { title: 'Where to search', ariaLabel: 'Where to search' },
  ...([['all', 'All'], ['message', 'Message'], ['author', 'Author'], ['id', 'ID']]).map(([value, text]) => h('option', { value }, text)));
const applyFilter = () => {
  clearTimeout(filterTimer);
  if (filterInput.value !== app.view.filter || filterScope.value !== app.view.filterScope) {
    setView({ filter: filterInput.value, filterScope: filterScope.value as FilterScope });
  }
};
let filterTimer = 0;
filterInput.oninput = () => {
  clearTimeout(filterTimer);
  filterTimer = window.setTimeout(applyFilter, 350);
};
filterInput.onkeydown = e => {
  if (e.key === 'Escape') filterInput.value = '';
  if (e.key === 'Escape' || e.key === 'Enter') applyFilter();
};
filterScope.onchange = applyFilter;

const toolbar = h('div', { className: 'toolbar', role: 'toolbar' },
  iconButton('layout-sidebar-left', 'Show branches', () => send({ type: 'showBranches' })),
  iconButton('refresh', 'Refresh', () => send({ type: 'refresh' })),
  iconButton('target', 'Go to the checked out branch', goToHead),
  h('span', { className: 'divider' }),
  ...toggles.slice(0, 3).map(t => t.button),
  h('span', { className: 'divider' }),
  ...toggles.slice(3).map(t => t.button),
  h('span', { className: 'spacer' }),
  h('div', { className: 'input-box filter-history' }, filterInput, icon('search'), filterScope)
);

function goToHead(): void {
  const { head } = app.snapshot ?? {};
  if (!head?.hash || history.reveal(head.hash)) return;
  history.scrollToTop();
  setView({ refs: [head.ref ?? 'HEAD'], all: false, filter: '' });
}

// --- Page -----------------------------------------------------------------------

const notices = h('div', { className: 'notices', role: 'status' });
const operation = h('div', { className: 'operation' });
const progress = h('div', { className: 'progress', hidden: true });
const busyText = h('div', { className: 'toast busy', hidden: true });
const toasts = h('div', { className: 'toasts', role: 'status' }, busyText);
const viewed = h('div', { className: 'viewed' });
const main = h('main', { className: 'content' }, toolbar, viewed, history.element, details.element);
const noRepo = h('div', { className: 'no-repo', hidden: true },
  h('p', {}, 'No Git repository is open.'),
  h('p', { className: 'muted' }, 'Open a folder that contains a Git repository to manage its branches.'));
document.body.append(progress, notices, operation, main, noRepo, toasts);

function notice(kind: 'info' | 'warning' | 'error', text: string): void {
  const bar = h('div', { className: `bar ${kind}` },
    icon(kind),
    h('span', { className: 'bar-text' }, text),
    kind === 'error' && link('Show Log', 'Open the Branch Studio output', () => act({ name: 'showLog' })),
    iconButton('close', 'Dismiss', () => bar.remove())
  );
  if (kind === 'info') {
    // Floats, because it goes away by itself: rows must not move under the mouse.
    bar.classList.add('toast');
    toasts.querySelector('.info')?.remove();
    toasts.prepend(bar);
    setTimeout(() => bar.remove(), 8000);
    return;
  }
  notices.prepend(bar);
  while (notices.children.length > 3) notices.lastElementChild!.remove();
}

function renderOperation(): void {
  const op = app.snapshot?.operation;
  operation.hidden = !op;
  if (!op) return;
  const repo = app.repos.find(r => r.root === app.root)?.name ?? '';
  const title = op.kind[0].toUpperCase() + op.kind.slice(1);
  operation.replaceChildren(h('div', { className: 'bar warning' },
    icon('warning'),
    h('span', { className: 'bar-text' },
      op.conflicts
        ? `${title} stopped with ${op.conflicts} conflicted file${op.conflicts > 1 ? 's' : ''} in the '${repo}' repository. `
        : `${title} in progress in the '${repo}' repository. `,
      op.conflicts > 0 && link('Resolve the conflicts', 'Open Source Control', () => act({ name: 'resolve' })),
      op.conflicts > 0 && ' and stage the files to continue.'
    ),
    h('button', { className: 'button', disabled: op.conflicts > 0, onclick: () => act({ name: 'continue' }) }, 'Continue'),
    op.kind !== 'merge' && h('button', { className: 'button secondary', onclick: () => act({ name: 'skip' }) }, 'Skip'),
    h('button', { className: 'button secondary', onclick: () => act({ name: 'abort' }) }, 'Abort')
  ));
}

function renderState(): void {
  const { repos, root, view } = app;
  noRepo.hidden = !!root;
  main.hidden = !root;
  const repo = repos.find(r => r.root === root);

  const names = view.refs.map(r => r.replace(/^refs\/(heads|remotes)\//, ''));
  viewed.replaceChildren(...(repos.length > 1 ? [`${repo?.name}   `] : []), 'Branch: ', ...(view.all ? ['All branches'] : names.flatMap((n, i) => [i ? ', ' : '', branchName(n)])));

  // While the user types, the field is ahead of the view.
  if (document.activeElement !== filterInput) filterInput.value = view.filter;
  filterScope.value = view.filterScope;
  updateToolbar();
  renderOperation();
}

history.onSelect = hash => send({ type: 'details', hash });
details.onClose = () => {
  history.selected = undefined;
  history.update();
};
details.onReveal = hash => {
  if (!history.reveal(hash)) send({ type: 'details', hash });
};

let busy = false;
let loading = false;
const updateProgress = () => (progress.hidden = !busy && !loading);

window.addEventListener('message', (event: MessageEvent<ToWebview>) => {
  const m = event.data;
  switch (m.type) {
    case 'init':
      app.prefs = m.prefs;
      app.dateFormat = m.dateFormat;
      details.applyHeight();
      history.applyColumns();
      history.update();
      updateToolbar();
      break;
    case 'state': {
      const repoChanged = app.root !== m.root;
      const viewChanged = JSON.stringify(app.view) !== JSON.stringify(m.view);
      Object.assign(app, { repos: m.repos, root: m.root, snapshot: m.snapshot, view: m.view });
      if (repoChanged) {
        clearTimeout(filterTimer);
        filterInput.value = m.view.filter;
      }
      renderState();
      if (repoChanged) {
        details.hide();
        history.clear();
      } else {
        if (viewChanged) history.scrollToTop();
        history.update();
      }
      break;
    }
    case 'history':
      history.setHistory(m);
      break;
    case 'details':
      if (m.details.hash === history.selected || !details.element.hidden) details.show(m.details, m.icons);
      break;
    case 'busy':
      busy = !!m.label;
      busyText.hidden = !busy;
      busyText.textContent = m.label ? `${m.label}...` : '';
      document.body.classList.toggle('is-busy', busy);
      updateProgress();
      break;
    case 'loading':
      loading = m.loading;
      updateProgress();
      break;
    case 'notice':
      notice(m.kind, m.text);
      break;
  }
});

send({ type: 'ready' });
