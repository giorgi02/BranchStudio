# Branch Studio

**The alternative to Visual Studio's branch manager, for VS Code.**

If you moved from Visual Studio to VS Code and miss the Manage Branches window, this is it: a branch tree in the side bar, the commit graph in an editor tab, and merge, rebase and cherry-pick a right-click away.

![Branch Studio in use: opening the history of another branch, reading a commit, showing all branches, cherry-picking a commit, and aborting a merge that stopped on a conflict](media/demo.gif)

## What carries over from Visual Studio

- **The branch tree.** Click a branch to read its history without checking it out; double-click to check it out. Local branches without a remote branch have a gray icon.
- **Incoming and outgoing commits.** They have their own sections, so you see what a pull brings in and what a push sends.
- **The commit graph.** Show one branch, several, or all of them, with labels for branches and tags. Filter by message, author or commit ID.
- **Branch menu.** Checkout, new branch, merge, rebase, fetch, pull, push, rename and delete.
- **Commit menu.** New branch, checkout, cherry-pick, revert and reset.
- **Commit details.** The full message and a tree of the changed files. Click a file to see its diff.

## Built for VS Code

- **Your existing sign-in.** Fetch, pull and push go through VS Code's built-in Git extension, so there is nothing new to configure.
- **Conflict banner.** When a merge, rebase, cherry-pick or revert stops on conflicts, open the files and continue, skip or abort from one place.
- **Safe by default.** Merging, rebasing, deleting, force pushing and hard resets ask for confirmation. If local changes block a checkout, you can stash them or bring them along.
- **Pull without checkout.** Update another branch while you stay on yours, when a fast-forward is possible.

## Installation

You need VS Code 1.90 or later, [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/). Build the extension from the source folder:

```
npm install
npm run package
```

Then run **Extensions: Install from VSIX...** from the Command Palette (`F1`) and choose the `.vsix` file that was created.

## Usage

Open a folder with a Git repository and click the **Branch Studio** icon in the Activity Bar, or run **Branch Studio: Manage Branches** from the Command Palette.

| Action | Result |
| --- | --- |
| Click a branch | Show its history |
| `Ctrl`+click a branch | Add it to the graph, or remove it |
| Double-click a branch | Check it out; a remote branch gets a local one |
| Right-click a branch or commit | Open its menu |
| `F2` / `Delete` in the tree | Rename / delete the branch |

To change how dates look in the history, set `branchStudio.dateFormat` (default `dd/MM/yyyy h:mm:ss tt`; use `HH` for a 24-hour clock).

## Development

Press `F5` in VS Code to run the extension in a separate window. Run the tests with `npm test` and the type checks with `npm run typecheck`.
