import type { ToWebview } from '../shared/protocol';
import { app, send } from './app';
import { h, icon } from './dom';
import { BranchTree } from './tree';

const tree = new BranchTree();
const progress = h('div', { className: 'progress', hidden: true });
const repoSelect = h('select', {
  className: 'repo-select', title: 'Repository', ariaLabel: 'Repository', hidden: true,
  onchange: () => send({ type: 'setRepo', root: repoSelect.value })
});
const filter = h('input', {
  type: 'text', placeholder: 'Filter', ariaLabel: 'Filter branches',
  oninput: () => {
    tree.filter = filter.value.trim();
    tree.render();
  },
  onkeydown: e => {
    if (e.key === 'ArrowDown') tree.element.focus();
    else if (e.key !== 'Escape') return;
    else {
      filter.value = tree.filter = '';
      tree.render();
    }
    e.preventDefault();
  }
});
const content = h('div', { className: 'side', hidden: true }, repoSelect, h('div', { className: 'input-box' }, filter, icon('search')), tree.element);
const noRepo = h('div', { className: 'empty', hidden: true }, 'No Git repository is open.');
document.body.append(progress, content, noRepo);

window.addEventListener('message', (event: MessageEvent<ToWebview>) => {
  const m = event.data;
  if (m.type === 'init') {
    app.prefs = m.prefs;
    tree.render();
  } else if (m.type === 'busy') progress.hidden = !m.label;
  else if (m.type === 'state') {
    const { repos, root, snapshot, view } = m;
    Object.assign(app, { repos, root, snapshot, view });
    content.hidden = !root;
    noRepo.hidden = !!root;
    repoSelect.hidden = repos.length < 2;
    repoSelect.replaceChildren(...repos.map(r => h('option', { value: r.root, title: r.root, selected: r.root === root }, r.name)));
    tree.render();
  }
});

send({ type: 'ready' });
