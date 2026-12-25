import * as vscode from 'vscode';
import { Studio } from './studio';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Branch Studio');
  const studio = new Studio(context, output);
  context.subscriptions.push(
    output,
    studio,
    vscode.window.registerWebviewViewProvider(Studio.viewId, studio, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.registerWebviewPanelSerializer(Studio.panelType, studio),
    vscode.commands.registerCommand('branchStudio.open', (source?: { rootUri?: vscode.Uri }) => studio.open(source?.rootUri)),
    vscode.commands.registerCommand('branchStudio.newBranch', () => studio.newBranch()),
    vscode.commands.registerCommand('branchStudio.fetch', () => studio.fetch()),
    vscode.commands.registerCommand('branchStudio.refresh', () => studio.refresh(true))
  );
}
