import {
  MarkdownView,
  Plugin,
  TFile,
  Menu,
  TFolder,
  Editor,
  MarkdownFileInfo,
  EventRef,
  normalizePath,
  stringifyYaml
} from 'obsidian';
import type { Extension } from '@codemirror/state';

import { PluginSettings, DEFAULT_SETTINGS } from './settings/settings';
import { MathSettingTab } from './settings/tab';

import { Provider } from './core/linker/provider-link-render';
import { LatexLinkProvider } from './core/linker/latex-provider';
import {
  createEquationNumberProcessor,
  refreshAllReadingViewEquations
} from 'core/equations/reading-view-equations';
import { CustomMathLinksProcessor } from './core/linker/reading-view-linker';
import { setupDOMObserver } from './core/linker/dom-observer';
import {
  createEquationNumberPlugin,
  refreshAllLivePreviewEquations,
  resetEquationPluginState
} from 'core/equations/live-preview-equations';
import {
  createObsitexAutoTemplatePlugin,
  DEFAULT_OBSITEX_TEMPLATE
} from './core/equations/obsitex-auto-template';
import {
  createLivePreviewLinkRendererPlugin,
  refreshAllLivePreviewLinks
} from './core/linker/live-preview-link-renderer';
import { VaultTextCache } from './core/vault-cache';
import { stripManagedTags } from './core/equations/tag-updater';
import { findDisplayMathBlocks, offsetToLineCol, computeLineStarts } from './utils/parse';

import { insertDisplayMath } from 'utils/plugin';
import { LinkAutocomplete } from 'ui/search/editor-suggest';
import { MathSearchModal } from 'ui/search/modal';
import { EquationBlock } from 'types';

import { patchSuggesterWithQuickPreview } from 'ui/quick-preview/patcher';
import { setupPagePreviewPatcher } from 'ui/quick-preview/pagePreviewPatcher';
import { processActiveNoteEquations, clearEquationCache } from './core/equations/numbering';
import { checkAndFixCalloutMath } from 'utils/fixer';
import { setupEquationScrollFix } from 'core/equations/equation-scroll-fix';
import { showNotice } from 'utils/obsidian';
import { setDebugMode } from 'utils/logger';
import { SnippetManager } from 'features/snippets/manager';
import { CustomNoteManager } from 'features/custom-notes/manager';
import { CustomCalloutManager } from 'features/custom-callouts/manager';
import { expandWikiLinksToCodeBlocks } from 'features/link-codeblock';
import type { TikzRenderer } from './features/tikz/renderer';
import {
  createRowLayoutProcessor,
  createLivePreviewRowLayoutPlugin,
  resetRowLayoutPluginState
} from './features/tikz/row-layout';
import { createTikzLivePreviewPlugin } from './features/tikz/live-preview-overlay';
import {
  TableMergeSelectionManager,
  createHtmlTablePostProcessor,
  createLivePreviewHtmlTablePlugin,
  resetHtmlTablePluginState
} from './features/table-merge';
import { AssetsManager } from './features/tikz-editor/assets-manager';

declare const process: { env: { NODE_ENV?: string } };
const isDev = process.env.NODE_ENV === 'development';

export default class LatexReferencer extends Plugin {
  declare settings: PluginSettings;
  editorExtensions!: Extension[];
  internalProviders: Provider[] = [];
  vaultCache!: VaultTextCache;
  snippetManager!: SnippetManager;
  customNoteManager!: CustomNoteManager;
  customCalloutManager!: CustomCalloutManager;
  tableMergeManager!: TableMergeSelectionManager;
  linkAutocomplete!: LinkAutocomplete;
  tikzRenderer!: TikzRenderer;
  isTikzEditorOpen = false;
  private isUnloaded = false;
  private cleanupEquationScrollFix?: () => void;
  private editorChangeRefreshTimer: number | null = null;

  async onload() {
    this.isUnloaded = false;
    await this.loadSettings();
    setDebugMode(this.settings.debug);

    this.vaultCache = new VaultTextCache(this);
    this.vaultCache.registerEvents();
    this.register(
      this.vaultCache.onUpdate(() => {
        if (this.isUnloaded) return;
        clearEquationCache();
        refreshAllLivePreviewEquations(this.app);
        refreshAllLivePreviewLinks(this.app);
        refreshAllReadingViewEquations(this);
      })
    );

    // Check version and show What's New modal if upgraded/first install
    const releaseVersion = this.manifest.version;
    this.app.workspace.onLayoutReady(async () => {
      if (this.isUnloaded) return;
      if (
        this.settings.currentVersion === null ||
        this.settings.currentVersion !== releaseVersion
      ) {
        const { WhatsNewModal } = await import('./ui/modals/WhatsNewModal');
        if (this.isUnloaded) return;
        new WhatsNewModal(this.app, this.manifest.id).open();
        this.settings.currentVersion = releaseVersion;
        await this.saveSettings();
      }
    });

    this.internalProviders.push(new LatexLinkProvider(this));

    // Snippets
    this.snippetManager = new SnippetManager(this);
    this.snippetManager.onLoad();

    // Custom Notes
    this.customNoteManager = new CustomNoteManager(this);
    this.customNoteManager.onLoad();

    // Custom Callouts
    this.customCalloutManager = new CustomCalloutManager(this);
    this.customCalloutManager.onLoad();

    // Table Cell Merge & HTML Table Support
    this.tableMergeManager = new TableMergeSelectionManager(this);
    this.register(this.tableMergeManager.register());

    // TikZJax Rendering
    this.app.workspace.onLayoutReady(async () => {
      if (this.isUnloaded) return;
      if (this.settings.enableTikzjax) {
        await this.initTikzRenderer();
      }
    });

    this.addSettingTab(new MathSettingTab(this.app, this));

    // Commands
    this.registerZoteroCommand();

    this.addCommand({
      id: 'fix-callout-equations',
      name: 'Fix callout equations in active note',
      editorCallback: (editor: Editor) => {
        const content = editor.getValue();
        const fixed = checkAndFixCalloutMath(content);
        if (fixed) {
          const lastLine = editor.lastLine();
          editor.replaceRange(
            fixed,
            { line: 0, ch: 0 },
            { line: lastLine, ch: editor.getLine(lastLine).length }
          );
          showNotice('Fixed callout equations.');
        } else {
          showNotice('No issues found or no changes needed.');
        }
      }
    });

    this.addCommand({
      id: 'remove-auto-equation-tags',
      name: 'Remove auto-generated tags from equations in active note',
      editorCallback: (editor: Editor) => {
        const content = editor.getValue();
        const blocks = findDisplayMathBlocks(content);
        const lineStarts = computeLineStarts(content);
        const edits: { from: number; to: number; insert: string }[] = [];

        for (const b of blocks) {
          const inner = content.slice(b.from + 2, b.to - 2);
          const stripped = stripManagedTags(inner);
          if (stripped !== null && stripped !== inner) {
            edits.push({ from: b.from + 2, to: b.to - 2, insert: stripped });
          }
        }

        if (edits.length === 0) {
          showNotice('No non-starred \\tag{...} commands found to remove.');
          return;
        }

        for (let i = edits.length - 1; i >= 0; i--) {
          const edit = edits[i];
          const fromLoc = offsetToLineCol(lineStarts, edit.from);
          const toLoc = offsetToLineCol(lineStarts, edit.to);
          editor.replaceRange(
            edit.insert,
            { line: fromLoc.line, ch: fromLoc.col },
            { line: toLoc.line, ch: toLoc.col }
          );
        }
        showNotice(`Removed auto-generated \\tag commands from ${edits.length} equation(s).`);
      }
    });

    this.addCommand({
      id: 'insert-display-math',
      name: 'Insert display math',
      editorCallback: insertDisplayMath
    });

    this.addCommand({
      id: 'insert-obsitex-block',
      name: 'Insert configuration block',
      editorCallback: (editor: Editor) => {
        const block = `\`\`\`obsitex\n${DEFAULT_OBSITEX_TEMPLATE}\n\`\`\`\n`;
        editor.replaceSelection(block);
      }
    });

    this.addCommand({
      id: 'expand-wikilinks-to-codeblocks',
      name: 'Expand wiki-links to code blocks',
      editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
        void expandWikiLinksToCodeBlocks(this.app, editor, ctx.file ?? null);
      }
    });

    this.addCommand({
      id: 'merge-table-cells',
      name: 'Merge selected table cells',
      editorCallback: () => {
        this.tableMergeManager.executeMergeCommand();
      }
    });

    this.addCommand({
      id: 'open-tikz-graphical-editor',
      name: 'Open TikZ graphical editor',
      editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
        const view = ctx instanceof MarkdownView ? ctx : null;
        void (async () => {
          const { findTikzBlockAtPos } = await import('utils/cm-utils');
          const { TikzEditorModal } = await import('./features/tikz-editor/tikz-editor-modal');
          const cmView = view
            ? (view.editor as unknown as { cm?: import('@codemirror/view').EditorView }).cm
            : undefined;
          const blockRange = cmView
            ? findTikzBlockAtPos(cmView.state.doc, cmView.state.selection.main.head)
            : null;
          const initialPos = blockRange?.from ?? cmView?.state.selection.main.head ?? 0;
          const initialSource = blockRange?.source ?? '';
          new TikzEditorModal(this.app, this, initialSource, (newSource: string) => {
            if (blockRange && cmView) {
              const liveRange = findTikzBlockAtPos(cmView.state.doc, initialPos) ?? blockRange;
              const prefixed = liveRange.calloutPrefix
                ? newSource
                    .split('\n')
                    .map(line => `${liveRange.calloutPrefix}${line}`)
                    .join('\n')
                : newSource;
              cmView.dispatch({
                changes: {
                  from: liveRange.from,
                  to: liveRange.to,
                  insert: liveRange.isEmpty ? `${prefixed}\n` : prefixed
                }
              });
              showNotice('TikZ block updated.');
            } else {
              editor.replaceSelection(`\`\`\`tikz\n${newSource}\n\`\`\`\n`);
              showNotice('TikZ block inserted.');
            }
          }).open();
        })();
      }
    });

    this.addCommand({
      id: 'search-equations',
      name: 'Search equations in active note',
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || view.getMode() !== 'source') {
          return false;
        }
        if (checking) {
          return true;
        }
        new MathSearchModal(this).open();
        return true;
      }
    });

    this.addCommand({
      id: 'export-current-file-to-pdf',
      name: 'Export current file to PDF',
      checkCallback: (checking: boolean) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!file) {
          return false;
        }
        if (checking) {
          return true;
        }
        void (async () => {
          const { ExportConfigModal } = await import('./ui/export-pdf/modal');
          new ExportConfigModal(this, file).open();
        })();

        return true;
      }
    });

    // Menu items for file export
    this.registerEvent(
      (
        this.app.workspace as unknown as {
          on(name: 'file-menu', callback: (menu: Menu, file: TFile | TFolder) => void): EventRef;
        }
      ).on('file-menu', (menu: Menu, file: TFile | TFolder) => {
        let title = file instanceof TFolder ? 'Export folder to PDF' : 'Export to PDF';
        if (isDev) {
          title = `${title} (dev)`;
        }

        menu.addItem(item => {
          item
            .setTitle(title)
            .setIcon('download')
            .setSection('action')
            .onClick(async () => {
              const { ExportConfigModal } = await import('./ui/export-pdf/modal');
              new ExportConfigModal(this, file).open();
            });
        });
      })
    );

    this.registerEvent(
      (
        this.app.workspace as unknown as {
          on(name: 'file-menu', callback: (menu: Menu, file: TFile | TFolder) => void): EventRef;
        }
      ).on('file-menu', (menu: Menu, file: TFile | TFolder) => {
        if (file instanceof TFolder) {
          let title = 'Export folder...';
          if (isDev) {
            title = `${title} (dev)`;
          }
          menu.addItem(item => {
            item.setTitle(title).setIcon('lucide-folder-down').setSection('action');
            const subMenu = (item as unknown as { setSubmenu: () => Menu }).setSubmenu();
            subMenu.addItem(sub =>
              sub
                .setTitle('Export each file to PDF')
                .setIcon('lucide-file-stack')
                .onClick(async () => {
                  const { ExportConfigModal } = await import('./ui/export-pdf/modal');
                  new ExportConfigModal(this, file, true).open();
                })
            );
            subMenu.addItem(sub =>
              sub
                .setTitle('Generate TOC.md file')
                .setIcon('lucide-file-text')
                .onClick(async () => {
                  await this.generateToc(file);
                })
            );
          });
        }
      })
    );

    // Editor Extensions
    this.editorExtensions = [];
    this.registerEditorExtension(this.editorExtensions);
    this.updateEditorExtensions();

    // Link autocompletion
    this.linkAutocomplete = new LinkAutocomplete(this);
    this.registerEditorSuggest(this.linkAutocomplete);

    const itemNormalizer = (item: EquationBlock) => ({
      linktext: item.$blockId ? `${item.$file}#^${item.$blockId}` : item.$file,
      sourcePath: item.$file,
      line: item.$position.start
    });

    patchSuggesterWithQuickPreview(this, LinkAutocomplete, itemNormalizer);
    patchSuggesterWithQuickPreview(this, MathSearchModal, itemNormalizer);

    // Markdown post processors for Reading View
    this.registerMarkdownCodeBlockProcessor('obsitex', (_source, el) => {
      el.addClass('texcore-hidden-block');
      el.empty();
    });
    this.registerMarkdownPostProcessor(createHtmlTablePostProcessor(this), -100);
    this.registerMarkdownPostProcessor(createEquationNumberProcessor(this));
    this.registerMarkdownPostProcessor(CustomMathLinksProcessor(this));
    this.registerMarkdownPostProcessor(createRowLayoutProcessor(this));

    setupPagePreviewPatcher(this);

    const refreshActiveEditors = () => {
      if (this.isUnloaded) return;
      refreshAllLivePreviewEquations(this.app);
      refreshAllLivePreviewLinks(this.app);
    };

    this.registerEvent(
      this.app.workspace.on('file-open', (file: TFile | null) => {
        if (!file) return;
        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (
          activeView &&
          activeView.file?.path === file.path &&
          typeof activeView.getViewData === 'function'
        ) {
          const data = activeView.getViewData();
          this.vaultCache.setText(file.path, data);
          processActiveNoteEquations(this, file, data);
        }
        refreshActiveEditors();
      })
    );

    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => {
        refreshActiveEditors();
      })
    );

    this.registerEvent(
      this.app.metadataCache.on('resolved', () => {
        refreshActiveEditors();
      })
    );

    this.registerEvent(
      this.app.metadataCache.on('changed', () => {
        clearEquationCache();
        refreshActiveEditors();
        refreshAllReadingViewEquations(this);
      })
    );

    this.registerEvent(
      this.app.workspace.on('editor-change', () => {
        if (this.editorChangeRefreshTimer !== null) {
          window.clearTimeout(this.editorChangeRefreshTimer);
        }
        this.editorChangeRefreshTimer = window.setTimeout(() => {
          this.editorChangeRefreshTimer = null;
          if (this.isUnloaded) return;
          clearEquationCache();
          refreshActiveEditors();
          refreshAllReadingViewEquations(this);
        }, 120);
      })
    );

    this.registerEvent(
      this.app.vault.on('modify', abstractFile => {
        if (abstractFile instanceof TFile && abstractFile.extension === 'md') {
          clearEquationCache(abstractFile.path);
        }
      })
    );

    this.app.workspace.onLayoutReady(() => {
      if (this.isUnloaded) return;
      this.register(setupDOMObserver(this));
      this.cleanupEquationScrollFix = setupEquationScrollFix(this);
      refreshActiveEditors();
    });
  }

  onunload() {
    this.isUnloaded = true;
    if (this.editorChangeRefreshTimer !== null) {
      window.clearTimeout(this.editorChangeRefreshTimer);
      this.editorChangeRefreshTimer = null;
    }
    clearEquationCache();
    this.vaultCache?.clear();
    resetEquationPluginState();
    resetRowLayoutPluginState();
    resetHtmlTablePluginState();
    AssetsManager.resetRegistryState();
    this.customCalloutManager?.onUnload();
    if (this.tikzRenderer) {
      this.tikzRenderer.onUnload();
    }
    this.cleanupEquationScrollFix?.();
  }

  async loadSettings() {
    const loaded = (await this.loadData()) as Partial<PluginSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(loaded ?? {}),
      prevConfig: {
        ...DEFAULT_SETTINGS.prevConfig,
        ...(loaded?.prevConfig ?? {})
      }
    };
  }

  async saveSettings() {
    clearEquationCache();
    setDebugMode(this.settings.debug);
    if (this.tikzRenderer) {
      this.tikzRenderer.clearCache();
      if (!this.settings.enableTikzjax && this.tikzRenderer.isLoaded) {
        this.tikzRenderer.onUnload();
      }
    }
    await this.saveData(this.settings);
    this.linkAutocomplete?.core?.refreshScope();
    refreshAllLivePreviewEquations(this.app);
    refreshAllLivePreviewLinks(this.app);
    refreshAllReadingViewEquations(this);
  }

  updateEditorExtensions() {
    this.editorExtensions.length = 0;
    this.editorExtensions.push(createEquationNumberPlugin(this));
    this.editorExtensions.push(createObsitexAutoTemplatePlugin());
    this.editorExtensions.push(createLivePreviewLinkRendererPlugin(this));
    this.editorExtensions.push(createLivePreviewRowLayoutPlugin(this));
    this.editorExtensions.push(createLivePreviewHtmlTablePlugin(this));
    this.editorExtensions.push(createTikzLivePreviewPlugin(this));
    this.app.workspace.updateOptions();
  }

  registerZoteroCommand() {
    const commandId = 'remove-duplicate-zotero-annotations';
    try {
      this.removeCommand(commandId);
    } catch {
      // Safe to ignore if not registered yet.
    }

    if (this.settings.enableZoteroCleanup) {
      this.addCommand({
        id: commandId,
        name: 'Remove duplicate Zotero annotations',
        editorCallback: (_editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
          if (ctx instanceof MarkdownView) {
            void (async () => {
              const { processZoteroCleanup } = await import('features/zotero-cleanup');
              await processZoteroCleanup(this, ctx);
            })();
          }
        }
      });
    }
  }

  async generateToc(root: TFolder | TFile) {
    const tocPath = normalizePath(
      root.path === '/' || root.path === '.' ? '_TOC_.md' : `${root.path}/_TOC_.md`
    );
    const frontmatter = stringifyYaml({
      toc: true,
      title: root.name || 'Root'
    }).trimEnd();
    let content = `---\n${frontmatter}\n---\n`;

    if (root instanceof TFolder) {
      const { traverseFolder } = await import('features/export-pdf/utils');
      const files = traverseFolder(root);
      for (const file of files) {
        if (file.name === '_TOC_.md') {
          continue;
        }
        content += `[[${file.path}]]\n`;
      }
    }
    const abstractFile = this.app.vault.getAbstractFileByPath(tocPath);
    if (abstractFile instanceof TFile) {
      await this.app.vault.modify(abstractFile, content);
    } else {
      await this.app.vault.create(tocPath, content);
    }
  }

  async initTikzRenderer() {
    if (!this.tikzRenderer) {
      const { TikzRenderer } = await import('./features/tikz/renderer');
      this.tikzRenderer = new TikzRenderer(this);
    }
    if (!this.tikzRenderer.isLoaded) {
      await this.tikzRenderer.onLoad();
    }
  }
}
