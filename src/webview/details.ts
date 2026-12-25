import { formatDate } from '../shared/date';
import type { CommitDetails, FileChange } from '../shared/protocol';
import { act, app, savePrefs, send } from './app';
import { draggable, h, icon, iconButton, link } from './dom';

const MAX_FILES = 1000;
const STATUS: Record<FileChange['status'], string> = {
  A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed', U: 'Unmerged'
};

/** The commit details under the history. */
export class Details {
  readonly element = h('section', { className: 'details', hidden: true, ariaLabel: 'Commit details' });
  onClose: () => void = () => {};
  /** Shows another commit in the history. */
  onReveal: (hash: string) => void = () => {};

  applyHeight(): void {
    this.element.style.height = `${app.prefs.detailsHeight ?? 220}px`;
  }

  hide(): void {
    this.element.hidden = true;
  }

  show(d: CommitDetails): void {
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
    const files = h('div', { className: 'details-files' },
      h('div', { className: 'details-files-header' },
        `Changes (${d.files.length})`,
        d.files.length > 1 && link('Open All', 'Open all changes in one editor', () => send({ type: 'openAll', hash: d.hash }))
      ),
      ...d.files.slice(0, MAX_FILES).map((file, index) => this.renderFile(d, file, index)),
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

  private renderFile(d: CommitDetails, file: FileChange, index: number): HTMLElement {
    const slash = file.path.lastIndexOf('/') + 1;
    const title = `${STATUS[file.status]}: ${file.oldPath ? `${file.oldPath} → ` : ''}${file.path}`;
    return h('button', { className: 'file-row', title, onclick: () => send({ type: 'openFile', hash: d.hash, index }) },
      icon('file'),
      h('span', { className: `file-name${file.status === 'D' ? ' deleted' : ''}` }, file.path.slice(slash)),
      h('span', { className: 'file-folder muted' }, file.path.slice(0, Math.max(0, slash - 1))),
      h('span', { className: `file-status status-${file.status}` }, file.status)
    );
  }
}
