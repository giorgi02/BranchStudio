import { formatDate } from '../shared/date';
import { MAX_FILES } from '../shared/fileTree';
import type { CommitDetails, FileIcons } from '../shared/protocol';
import { act, app, savePrefs, send } from './app';
import { draggable, h, iconButton, link } from './dom';
import { FileTree } from './fileTree';

/** The commit details under the history. */
export class Details {
  readonly element = h('section', { className: 'details', hidden: true, ariaLabel: 'Commit details' });
  private readonly tree = new FileTree();
  onClose: () => void = () => {};
  /** Shows another commit in the history. */
  onReveal: (hash: string) => void = () => {};

  applyHeight(): void {
    this.element.style.height = `${app.prefs.detailsHeight ?? 220}px`;
  }

  hide(): void {
    this.element.hidden = true;
  }

  show(d: CommitDetails, icons?: FileIcons): void {
    this.applyHeight();
    const handle = h('div', { className: 'details-handle' });
    draggable(handle, () => {
      const start = this.element.offsetHeight;
      return (_, dy) => {
        app.prefs.detailsHeight = Math.max(100, Math.min(innerHeight - 200, start - dy));
        this.applyHeight();
      };
    }, () => savePrefs({ detailsHeight: app.prefs.detailsHeight }));

    const person = (label: string, name: string, email: string, date: number) => h('div', { className: 'details-person' },
      h('span', { className: 'muted' }, label), ` ${name} <${email}>, ${formatDate(date, app.dateFormat)}`);
    this.tree.show(d, icons);
    const files = h('div', { className: 'details-files' },
      h('div', { className: 'details-files-header' },
        `Changes (${d.files.length})`,
        d.files.length > 1 && link('Open All', 'Open all changes in one editor', () => send({ type: 'openAll', hash: d.hash }))
      ),
      this.tree.element,
      d.files.length > MAX_FILES && h('div', { className: 'empty' }, `Only the first ${MAX_FILES} files are listed.`)
    );

    this.element.replaceChildren(
      handle,
      h('div', { className: 'details-info' },
        h('div', { className: 'details-title' },
          h('strong', {}, `Commit ${d.hash.slice(0, 8)}`),
          iconButton('copy', 'Copy commit ID', () => act({ name: 'copy', text: d.hash })),
          h('span', { className: 'spacer' }),
          iconButton('close', 'Close details', () => {
            this.hide();
            this.onClose();
          })
        ),
        h('div', { className: 'details-message' }, d.message),
        person('Author', d.author, d.email, d.date),
        (d.committer !== d.author || d.commitDate !== d.date) && person('Committer', d.committer, d.committerEmail, d.commitDate),
        d.parents.length > 0 && h('div', { className: 'details-person' },
          h('span', { className: 'muted' }, d.parents.length > 1 ? 'Parents ' : 'Parent '),
          ...d.parents.map(p => link(p.slice(0, 8), 'Show this commit in the history', () => this.onReveal(p)))
        )
      ),
      files
    );
    this.element.hidden = false;
  }
}
