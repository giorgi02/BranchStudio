# Branch Studio

**Visual Studio's Manage Branches window, in VS Code.**

See every branch, follow the commit graph, and merge, rebase or cherry-pick with a right-click. Branches live in the side bar, history opens in an editor tab, and you rarely need to remember a Git command.

![Branch Studio: the branch tree on the left, the commit graph and commit details on the right](media/screenshots/overview.png)

## Why Branch Studio

- **Look before you switch.** Click a branch to read its history. Your working folder stays as it is until you check the branch out.
- **Know what will move.** Incoming and outgoing commits have their own sections, so you see what a pull brings in and what a push sends.
- **Work where you point.** Merge, rebase, cherry-pick, revert and reset are in the context menu of the branch or commit they apply to.
- **Feel at home.** If you come from Visual Studio, the layout is the one you already know.

## Features

### The whole repository on one graph

Show one branch, `Ctrl`+click to compare several, or turn on all branches at once. Labels mark local branches, remote branches and tags, and you can filter the history by message, author or commit ID.

![Commit graph with all branches](media/screenshots/graph.png)

### Every operation is a right-click away

<table>
  <tr>
    <th>On a branch</th>
    <th>On a commit</th>
  </tr>
  <tr>
    <td valign="top"><img src="media/screenshots/branch-menu.png" width="236" alt="Branch menu: checkout, new branch, merge, rebase, fetch, pull, push, rename, delete"></td>
    <td valign="top"><img src="media/screenshots/commit-menu.png" width="620" alt="Commit menu: new branch, checkout, cherry-pick, revert, reset"></td>
  </tr>
</table>

Merging, rebasing, deleting, force pushing and hard resets ask for confirmation first. If local changes block a checkout, Branch Studio offers to stash them or bring them along.

### Conflicts without the guesswork

When a merge, rebase, cherry-pick or revert stops on conflicts, a banner tells you what happened and takes you to the files. Continue, skip or abort from the same place.

![Banner shown when a merge stops on a conflict](media/screenshots/conflict.png)

### Also included

- **Commit details:** the full message, author and a tree of the changed files. Click a file to see its diff, or open all changes in one editor. File icons come from [vscode-icons](https://marketplace.visualstudio.com/items?itemName=vscode-icons-team.vscode-icons) when it is installed, otherwise from the icon theme you use in VS Code.
- **Pull without checkout:** update another branch while you stay on yours, when a fast-forward is possible.
- **Your existing sign-in:** fetch, pull and push go through VS Code's built-in Git extension, so there is nothing new to configure.

## Installation

You need VS Code 1.90 or later, [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/). Build the extension from the source folder:

```
npm install
npm run package
```

Then run **Extensions: Install from VSIX...** from the Command Palette (`F1`) and choose the `.vsix` file that was created.

## Getting started

Open a folder with a Git repository, then use any of these:

- the **Branch Studio** icon in the Activity Bar
- the branch button in the title of the Source Control view
- `F1` → **Branch Studio: Manage Branches**

| Action | Result |
| --- | --- |
| Click a branch | Show its history without checking it out |
| `Ctrl`+click a branch | Add it to the graph, or remove it |
| Double-click a branch | Check it out; a remote branch gets a local one |
| Right-click a branch or commit | Open its menu |
| Click a commit | Show its details and changed files |
| `F2` / `Delete` in the tree | Rename / delete the branch |

`Ctrl+B` hides the side bar when you want more room for the graph. The first button in the tab brings the branches back.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `branchStudio.dateFormat` | `dd/MM/yyyy h:mm:ss tt` | Date format in the history. Use `HH` for a 24-hour clock. |

## Development

```
npm install
npm test
npm run typecheck
```

Press `F5` in VS Code to run the extension in a separate window.

| Path | Contents |
| --- | --- |
| `src/git.ts` | Git commands and parsing of their output |
| `src/actions.ts` | Operations and confirmations |
| `src/studio.ts` | Shared state, the side bar view and the tab, refresh and history loading |
| `src/shared/graph.ts` | The graph algorithm |
| `src/webview/` | The interface: `sidebarPage.ts` for branches, `historyPage.ts` for commits |
