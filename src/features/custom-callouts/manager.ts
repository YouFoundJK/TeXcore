import { Command, Editor } from 'obsidian';
import type LatexReferencer from '../../main';
import { CustomCallout } from '../../settings/settings';
import { getAllWorkspaceWindows } from '../../utils/cm-utils';
import { formatColorToRgb } from '../../utils/color';
import { logDebug, logWarn, logError } from '../../utils/logger';

export { formatColorToRgb };

const CALLOUT_TYPE_SAFE_RE = /^[a-z0-9_-]+$/i;
const RGB_TRIPLET_RE = /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/;
const CALLOUT_ICON_SAFE_RE = /^[a-z0-9_-]+$/i;
const STYLE_ID = 'texcore-custom-callouts';

export class CustomCalloutManager {
  private registeredCommandIds: string[] = [];
  private appliedCssVars = new Set<string>();
  private listenersRegistered = false;

  constructor(private plugin: LatexReferencer) {}

  /**
   * Registers workspace listeners ONCE and applies styles & commands.
   * Settings updates should call `refresh()` instead of `onLoad()`.
   */
  onLoad(): void {
    this.refresh();

    if (!this.listenersRegistered && this.plugin?.app?.workspace) {
      this.listenersRegistered = true;
      this.plugin.registerEvent(
        this.plugin.app.workspace.on('layout-change', () => {
          this.updateStyles();
        })
      );
      this.plugin.registerEvent(
        this.plugin.app.workspace.on('active-leaf-change', () => {
          this.updateStyles();
        })
      );
    }
  }

  /**
   * Re-applies callout styles and re-registers commands without duplicating workspace listeners.
   */
  refresh(): void {
    this.updateStyles();
    this.registerCommands();
  }

  onUnload(): void {
    this.removeStyles();
    this.unregisterCommands();
  }

  private getDocuments(): Document[] {
    const docs: Document[] = [];
    for (const win of getAllWorkspaceWindows(this.plugin.app)) {
      if (win.document && !docs.includes(win.document)) {
        docs.push(win.document);
      }
    }
    if (docs.length === 0 && typeof activeDocument !== 'undefined' && activeDocument) {
      docs.push(activeDocument);
    }
    return docs;
  }

  updateStyles(): void {
    const callouts = this.plugin.settings.customCallouts || [];
    const docs = this.getDocuments();

    if (docs.length === 0) {
      logWarn('CustomCallouts', 'No valid document context found to apply custom callout styles.');
      return;
    }

    let css = '';
    const nextCssVars = new Map<string, string>();

    for (const callout of callouts) {
      const type = callout.type ? callout.type.trim().toLowerCase() : '';
      if (!type || !CALLOUT_TYPE_SAFE_RE.test(type)) continue;

      const rawRgb = callout.color ? formatColorToRgb(callout.color) : '';
      const formattedColor = RGB_TRIPLET_RE.test(rawRgb) ? rawRgb : '';
      const rawIcon = callout.icon ? callout.icon.trim() : '';
      const icon = CALLOUT_ICON_SAFE_RE.test(rawIcon) ? rawIcon : '';

      const declarations: string[] = [];
      if (formattedColor) {
        declarations.push(`  --callout-color: ${formattedColor};`);
        declarations.push(`  border: 1px solid rgba(${formattedColor}, 0.35);`);
        declarations.push(`  background-color: rgba(${formattedColor}, 0.08);`);
        nextCssVars.set(`--callout-color-${type}`, formattedColor);
      }
      if (icon) {
        declarations.push(`  --callout-icon: ${icon};`);
        nextCssVars.set(`--callout-icon-${type}`, icon);
      }

      if (declarations.length > 0) {
        const selectors = [
          `body .callout[data-callout="${type}"]`,
          `.markdown-rendered .callout[data-callout="${type}"]`,
          `.cm-callout[data-callout="${type}"]`,
          `.cm-embed-block .callout[data-callout="${type}"]`,
          `.callout[data-callout="${type}"]`
        ];
        css += `${selectors.join(',\n')} {\n${declarations.join('\n')}\n}\n\n`;

        if (formattedColor) {
          const titleSelectors = [
            `body .callout[data-callout="${type}"] .callout-title`,
            `.markdown-rendered .callout[data-callout="${type}"] .callout-title`,
            `.cm-callout[data-callout="${type}"] .callout-title`,
            `.callout[data-callout="${type}"] .callout-title`,
            `body .callout[data-callout="${type}"] .callout-icon`,
            `.markdown-rendered .callout[data-callout="${type}"] .callout-icon`,
            `.cm-callout[data-callout="${type}"] .callout-icon`,
            `.callout[data-callout="${type}"] .callout-icon`
          ];
          css += `${titleSelectors.join(',\n')} {\n  color: rgb(${formattedColor});\n}\n\n`;
        }
      }
    }

    for (const doc of docs) {
      if (doc.body) {
        // Clean up any stale CSS variables from deleted/renamed callouts.
        for (const oldVar of this.appliedCssVars) {
          if (!nextCssVars.has(oldVar)) {
            doc.body.style.removeProperty(oldVar);
          }
        }
        for (const [varName, varVal] of nextCssVars) {
          doc.body.style.setProperty(varName, varVal);
        }
      }

      if (!doc.head) continue;

      let styleEl = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
      if (!styleEl) {
        styleEl = doc.createElement('style');
        styleEl.id = STYLE_ID;
        doc.head.appendChild(styleEl);
      }

      styleEl.textContent = css;
    }

    this.appliedCssVars = new Set(nextCssVars.keys());
  }

  removeStyles(): void {
    const docs = this.getDocuments();
    for (const doc of docs) {
      if (doc.body) {
        for (const varName of this.appliedCssVars) {
          doc.body.style.removeProperty(varName);
        }
      }
      doc.getElementById(STYLE_ID)?.remove();
    }
    this.appliedCssVars.clear();
  }

  unregisterCommands(): void {
    for (const cmdId of this.registeredCommandIds) {
      try {
        this.plugin.removeCommand(cmdId);
      } catch (e) {
        logError('CustomCallouts', `Failed to remove command ${cmdId}`, e);
      }
    }
    this.registeredCommandIds = [];
  }

  registerCommands(): void {
    this.unregisterCommands();

    const callouts = this.plugin.settings.customCallouts || [];
    for (const item of callouts) {
      if (item.registerCommand === false) continue;
      const type = item.type ? item.type.trim().toLowerCase() : '';
      if (!type || !CALLOUT_TYPE_SAFE_RE.test(type)) continue;

      const displayName = item.title?.trim() || item.type;
      const commandId = `insert-callout-${item.id}`;

      const commandConfig: Command = {
        id: commandId,
        name: `Insert callout: ${displayName}`,
        editorCallback: (editor: Editor) => {
          this.insertCallout(editor, item);
        }
      };

      if (item.hotkeyKey && item.hotkeyKey.trim()) {
        commandConfig.hotkeys = [
          {
            modifiers: item.hotkeyModifiers || [],
            key: item.hotkeyKey.trim()
          }
        ];
      }

      this.plugin.addCommand(commandConfig);
      this.registeredCommandIds.push(commandId);
    }
    logDebug('CustomCallouts', 'Registered commands:', this.registeredCommandIds);
  }

  insertCallout(editor: Editor, item: CustomCallout): void {
    const type = item.type ? item.type.trim().toLowerCase() : 'note';
    const title = item.title?.trim() || '';
    const headerLine = title ? `> [!${type}] ${title}` : `> [!${type}]`;

    const selection = editor.getSelection();
    if (selection && selection.length > 0) {
      const selectedLines = selection.split(/\r?\n/);
      const prefixed = selectedLines.map(line => `> ${line}`).join('\n');
      editor.replaceSelection(`${headerLine}\n${prefixed}`);
    } else {
      const cursor = editor.getCursor();
      const lineText = editor.getLine(cursor.line);
      const isEmptyLine = lineText.trim() === '';
      const insertText = isEmptyLine ? `${headerLine}\n> ` : `\n${headerLine}\n> `;
      editor.replaceRange(insertText, cursor);
      const targetLine = isEmptyLine ? cursor.line + 1 : cursor.line + 2;
      editor.setCursor({ line: targetLine, ch: 2 });
    }
  }
}
