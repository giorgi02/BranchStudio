import { formatDate } from '../shared/date';
import { GraphBuilder, GraphRow } from '../shared/graph';
import type { Branch, Commit, ToWebview } from '../shared/protocol';
import { act, app, currentName, savePrefs, send } from './app';
import { branchName, draggable, h, icon, link, svg } from './dom';
import { MenuItem, showMenu } from './menu';
import { branchMenu } from './tree';

const ROW = 24;
const LANE = 10;
const COLORS = 8;
const OVERSCAN = 10;
const COLUMNS = [
  { id: 'refs', title: 'Branch / Tag', width: 230 },
  { id: 'graph', title: 'Graph', width: 100 },
  { id: 'message', title: 'Message', width: 0 },
  { id: 'author', title: 'Author', width: 110 },
  { id: 'date', title: 'Date', width: 170 },
  { id: 'id', title: 'ID', width: 80 }
];

type Badge = { kind: 'head' | 'local' | 'remote' | 'tag'; name: string; title: string; synced?: boolean; branch?: Branch };
type Row = { section: 'incoming' | 'local' } | { commit: Commit; graph: GraphRow };

/** The commit table. Only the rows on screen exist in the page. */
export class History {
  readonly element = h('div', { className: 'history', tabIndex: 0, role: 'grid', ariaLabel: 'Commit history' });
  selected?: string;
  onSelect: (hash: string) => void = () => {};

  private readonly header = h('div', { className: 'history-header', role: 'row' });
  private readonly body = h('div', { className: 'history-body' });
  private readonly message = h('div', { className: 'empty' });
  private rows: Row[] = [];
  private incoming?: Commit[];
  private incomingGraph: GraphRow[] = [];
  private outgoing = new Set<string>();
  private commits: Commit[] = [];
  private graph = new GraphBuilder();
  private hasMore = false;
  private requestedMore = false;
  private loaded = false;
  private closed = new Set<'incoming' | 'local'>();
  private badges = new Map<string, Badge[]>();
  private frame = 0;

  constructor() {
    this.element.append(this.header, this.body, this.message);
    this.element.addEventListener('scroll', () => this.schedule());
    this.element.addEventListener('keydown', e => this.onKey(e));
    new ResizeObserver(() => this.schedule()).observe(this.element);
    this.renderHeader();
  }

  // --- Data -----------------------------------------------------------------

  setHistory(m: Extract<ToWebview, { type: 'history' }>): void {
    this.requestedMore = false;
    this.hasMore = m.hasMore;
    if (m.append) this.commits.push(...m.commits);
    else {
      this.loaded = true;
      this.commits = m.commits;
      this.graph = new GraphBuilder();
      this.incoming = m.incoming;
      this.outgoing = new Set(m.outgoing);
      const incoming = new GraphBuilder();
      incoming.add(this.graphInput(m.incoming ?? []));
      this.incomingGraph = incoming.rows;
    }
    this.graph.add(this.graphInput(m.commits));
    this.update();
  }

  /** Call when the refs or the view changed. */
  update(): void {
    this.buildBadges();
    this.rows = [];
    const section = (id: 'incoming' | 'local', commits: Commit[], graph: GraphRow[]) => {
      this.rows.push({ section: id });
      if (!this.closed.has(id)) commits.forEach((commit, i) => this.rows.push({ commit, graph: graph[i] }));
    };
    if (this.loaded && app.snapshot) {
      if (this.singleLocal()) section('incoming', this.incoming ?? [], this.incomingGraph);
      section('local', this.commits, this.graph.rows);
    }
    this.message.textContent = !this.loaded || this.commits.length ? '' : app.view.filter ? 'No commits match the filter.' : 'No commits yet.';
    this.body.style.height = `${this.rows.length * ROW}px`;
    this.render();
  }

  clear(): void {
    this.loaded = false;
    this.commits = [];
    this.incoming = undefined;
    this.graph = new GraphBuilder();
    this.selected = undefined;
    this.element.scrollTop = 0;
    this.update();
  }

  scrollToTop(): void {
    this.element.scrollTop = 0;
  }

  /** Scrolls to a commit and selects it; returns false when it is not loaded. */
  reveal(hash: string): boolean {
    const index = this.rows.findIndex(r => 'commit' in r && r.commit.hash === hash);
    if (index < 0) return false;
    this.select(index);
    return true;
  }

  private graphInput(commits: Commit[]) {
    // Filtered commits are not neighbours, so lines between them would be wrong.
    const parents = (c: Commit) => (app.view.filter.trim() ? [] : app.view.firstParent ? c.parents.slice(0, 1) : c.parents);
    return commits.map(c => ({ hash: c.hash, parents: parents(c) }));
  }

  private singleLocal(): Branch | undefined {
    const { view, snapshot } = app;
    if (view.all || view.refs.length !== 1) return undefined;
    return snapshot?.branches.find(b => b.ref === view.refs[0] && b.kind === 'local');
  }

  private buildBadges(): void {
    this.badges.clear();
    const { snapshot, prefs } = app;
    if (!snapshot) return;
    const add = (hash: string, badge: Badge) => {
      const list = this.badges.get(hash);
      if (list) list.push(badge);
      else this.badges.set(hash, [badge]);
    };
    const { head, branches, tags } = snapshot;
    const showRemote = prefs.showRemote !== false;
    const merged = new Set<string>(); // remote branches shown as part of their local branch
    if (!head.ref && head.hash) add(head.hash, { kind: 'head', name: 'HEAD', title: 'HEAD (detached)' });
    if (prefs.showLocal !== false) {
      const locals = branches.filter(b => b.kind === 'local').sort((a, b) => Number(b.ref === head.ref) - Number(a.ref === head.ref));
      for (const branch of locals) {
        const synced = showRemote && branches.some(b => b.ref === branch.upstream && b.hash === branch.hash);
        if (synced) merged.add(branch.upstream!);
        const upstream = synced ? `\nSame commit as ${branch.upstream!.replace('refs/remotes/', '')}` : '';
        add(branch.hash, { kind: branch.ref === head.ref ? 'head' : 'local', name: branch.name, title: branch.name + upstream, synced, branch });
      }
    }
    if (showRemote) {
      for (const branch of branches) {
        if (branch.kind === 'remote' && !merged.has(branch.ref)) add(branch.hash, { kind: 'remote', name: branch.name, title: branch.name, branch });
      }
    }
    if (prefs.showTags !== false) for (const tag of tags) add(tag.hash, { kind: 'tag', name: tag.name, title: `Tag: ${tag.name}` });
  }

  // --- Rendering ------------------------------------------------------------

  applyColumns(): void {
    const widths = COLUMNS.map(c => app.prefs.columns?.[c.id] ?? c.width);
    this.element.style.setProperty('--columns', COLUMNS.map((c, i) => (c.id === 'message' ? 'minmax(0, 1fr)' : `${widths[i]}px`)).join(' '));
    // Every row is a grid of its own, so all need the same width for the columns to line up.
    this.element.style.setProperty('--table-width', `${widths.reduce((sum, w) => sum + w, 160)}px`);
  }

  private renderHeader(): void {
    COLUMNS.forEach((column, i) => {
      const cell = h('div', { className: 'header-cell', role: 'columnheader' }, column.title);
      if (i < COLUMNS.length - 1) {
        // The message column fills the free space, so edges to its right resize the column after them.
        const left = i < COLUMNS.findIndex(c => c.id === 'message');
        const resized = left ? column : COLUMNS[i + 1];
        const handle = h('div', { className: 'column-handle' });
        draggable(handle, () => {
          const start = app.prefs.columns?.[resized.id] ?? resized.width;
          return dx => {
            const width = Math.max(40, start + (left ? dx : -dx));
            app.prefs.columns = { ...app.prefs.columns, [resized.id]: width };
            this.applyColumns();
          };
        }, () => savePrefs({ columns: app.prefs.columns }));
        cell.append(handle);
      }
      this.header.append(cell);
    });
  }

  private schedule(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.render());
  }

  private render(): void {
    const top = this.element.scrollTop;
    const first = Math.max(0, Math.floor(top / ROW) - OVERSCAN);
    const last = Math.min(this.rows.length, Math.ceil((top + this.element.clientHeight) / ROW) + OVERSCAN);
    this.body.replaceChildren(...this.rows.slice(first, last).map((row, i) => {
      const element = 'section' in row ? this.renderSection(row.section) : this.renderCommit(row.commit, row.graph, first + i);
      element.style.top = `${(first + i) * ROW}px`;
      return element;
    }));
    if (this.hasMore && !this.requestedMore && !this.closed.has('local') && last > this.rows.length - 100) {
      this.requestedMore = true;
      send({ type: 'loadMore' });
    }
  }

  private renderSection(id: 'incoming' | 'local'): HTMLElement {
    const branch = this.singleLocal();
    const closed = this.closed.has(id);
    const row = h('div', { className: 'section-row', role: 'row' });
    const toggle = h('button', {
      className: 'section-toggle',
      ariaExpanded: String(!closed),
      onclick: () => {
        if (!this.closed.delete(id)) this.closed.add(id);
        this.update();
      }
    }, icon(closed ? 'chevron-right' : 'chevron-down'));
    row.append(toggle);
    if (id === 'incoming') {
      toggle.append(branch!.upstream ? `Incoming (${branch!.behind})` : branch!.gone ? 'Incoming (upstream was deleted)' : 'Incoming (no upstream)');
      row.append(
        link('Fetch', 'Download new commits without changing your branches', () => act({ name: 'fetch', ref: branch!.ref })),
        h('span', { className: 'divider' }),
        link('Pull', `Pull '${branch!.name}'`, () => act({ name: 'pull', ref: branch!.ref }), !branch!.upstream)
      );
    } else if (branch) {
      toggle.append(branch.upstream ? `Local History (${branch.ahead} Outgoing)` : 'Local History');
      row.append(
        link(branch.upstream ? 'Push' : 'Publish', branch.upstream ? `Push '${branch.name}'` : `Push '${branch.name}' and set its upstream`, () => act({ name: 'push', ref: branch.ref })),
        h('span', { className: 'divider' }),
        link('Sync', 'Pull, then push', () => act({ name: 'sync', ref: branch.ref }), !branch.upstream)
      );
    } else toggle.append('History');
    return row;
  }

  private renderCommit(commit: Commit, graph: GraphRow, index: number): HTMLElement {
    const date = formatDate(commit.date, app.dateFormat);
    const selected = commit.hash === this.selected;
    const row = h('div', { className: `commit-row${selected ? ' selected' : ''}`, role: 'row', ariaSelected: String(selected) },
      this.renderBadges(commit),
      h('div', { className: 'cell graph-cell' }, renderGraph(graph, commit, app.snapshot?.head.hash === commit.hash)),
      h('div', { className: 'cell', title: commit.subject },
        this.outgoing.has(commit.hash) && h('span', { title: 'Not pushed yet' }, icon('arrow-up', 'outgoing')),
        commit.subject
      ),
      h('div', { className: 'cell', title: `${commit.author} <${commit.email}>` }, icon('account', 'avatar'), commit.author),
      h('div', { className: 'cell', title: date }, date),
      h('div', { className: 'cell mono', title: commit.hash }, commit.hash.slice(0, 8))
    );
    row.addEventListener('click', () => this.select(index));
    row.addEventListener('contextmenu', e => {
      e.preventDefault();
      this.select(index);
      showMenu(e.clientX, e.clientY, commitMenu(commit));
    });
    return row;
  }

  private renderBadges(commit: Commit): HTMLElement {
    const cell = h('div', { className: 'cell badges' });
    this.badges.get(commit.hash)?.forEach((badge, i) => {
      // Like Visual Studio: the first name in full, the others as icons.
      const element = h('span', { className: `badge ${badge.kind}`, title: badge.title },
        icon(badge.kind === 'tag' ? 'tag' : badge.kind === 'remote' ? 'cloud' : 'git-branch'),
        i === 0 && branchName(badge.name),
        !!badge.synced && icon('cloud', 'synced')
      );
      const { branch } = badge;
      if (branch) {
        element.addEventListener('contextmenu', e => {
          e.preventDefault();
          e.stopPropagation();
          showMenu(e.clientX, e.clientY, branchMenu(branch));
        });
      }
      cell.append(element);
    });
    return cell;
  }

  // --- Selection ------------------------------------------------------------

  private select(index: number): void {
    const row = this.rows[index];
    if (!row || !('commit' in row)) return;
    const changed = this.selected !== row.commit.hash;
    this.selected = row.commit.hash;
    const headerHeight = this.header.offsetHeight;
    const visible = this.element.clientHeight - headerHeight;
    if (index * ROW < this.element.scrollTop) this.element.scrollTop = index * ROW;
    else if ((index + 1) * ROW > this.element.scrollTop + visible) this.element.scrollTop = (index + 1) * ROW - visible;
    this.render();
    if (changed) this.onSelect(row.commit.hash);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target !== this.element) return;
    const current = this.rows.findIndex(r => 'commit' in r && r.commit.hash === this.selected);
    const page = Math.max(1, Math.floor(this.element.clientHeight / ROW) - 2);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
    if (step) {
      const direction = Math.sign(step);
      let index = Math.max(0, Math.min(this.rows.length - 1, current + step));
      while (this.rows[index] && 'section' in this.rows[index]) index += direction;
      this.select(index);
    } else if (e.key === 'ContextMenu' && current >= 0) {
      const row = this.rows[current] as Extract<Row, { commit: Commit }>;
      const box = this.element.getBoundingClientRect();
      showMenu(box.left + 260, box.top + this.header.offsetHeight + (current + 1) * ROW - this.element.scrollTop, commitMenu(row.commit));
    } else return;
    e.preventDefault();
  }
}

function commitMenu(commit: Commit): MenuItem[] {
  const current = currentName();
  const busy = !!app.snapshot?.operation;
  const isHead = app.snapshot?.head.hash === commit.hash;
  const run = (name: Parameters<typeof act>[0]['name']) => () => act({ name, hash: commit.hash });
  return [
    { label: 'New Branch...', run: run('newBranch') },
    { label: 'Checkout (Detached)', run: run('checkoutCommit') },
    'separator',
    { label: `Cherry-Pick onto '${current}'`, run: run('cherryPick'), disabled: busy || isHead },
    { label: `Revert on '${current}'`, run: run('revert'), disabled: busy },
    { label: `Reset '${current}' to Here...`, run: run('reset'), disabled: busy },
    'separator',
    { label: 'Copy Commit ID', run: () => act({ name: 'copy', text: commit.hash }) },
    { label: 'Copy Message', run: () => act({ name: 'copy', text: commit.subject }) }
  ];
}

function renderGraph(row: GraphRow, commit: Commit, isHead: boolean): SVGElement {
  const x = (lane: number) => 10 + lane * LANE;
  const mid = ROW / 2;
  const lanes = Math.max(row.lane, ...row.top.map(s => Math.max(s.from, s.to)), ...row.bottom.map(s => Math.max(s.from, s.to)));
  const root = svg('svg', { width: x(lanes) + 10, height: ROW });
  const line = (from: number, to: number, y: number, color: number) => {
    const [a, b] = [x(from), x(to)];
    // Each line runs from one row's centre to the next; the svg clips it to this row.
    const d = a === b ? `M${a} ${y}V${y + ROW}` : `M${a} ${y}C${a} ${y + mid} ${b} ${y + mid} ${b} ${y + ROW}`;
    root.append(svg('path', { d, class: `line color${color % COLORS}` }));
  };
  for (const s of row.top) line(s.from, s.to, -mid, s.color);
  for (const s of row.bottom) line(s.from, s.to, mid, s.color);
  const solid = isHead || commit.parents.length > 1;
  root.append(svg('circle', { cx: x(row.lane), cy: mid, r: isHead ? 5.5 : 4, class: `${solid ? 'solid' : 'hollow'} color${row.color % COLORS}` }));
  return root;
}
