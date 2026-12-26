import {
  App,
  Editor,
  EditorSuggestContext,
  Instruction,
  KeymapEventHandler,
  Scope,
  SearchResult,
  TFile,
  finishRenderMath,
  prepareFuzzySearch,
  prepareSimpleSearch,
  renderMath,
  sortSearchResults
} from 'obsidian';
import { showNotice } from 'utils/obsidian';
import LatexReferencer from 'main';
import { EquationBlock } from 'types';
import { LEAF_OPTION_TO_ARGS } from '../../settings/settings';
import { getModifierNameInPlatform, openFileAndSelectPosition } from 'utils/obsidian';
import { insertBlockIdIfNotExist } from 'utils/plugin';
import { MathSearchModal } from './modal';
import { ActiveNoteEquationProvider } from 'core/equations/provider-equation';
import { parseObsitexConfig } from 'utils/obsitex';
import { getAllSupplementEquations } from 'core/equations/supplement-resolver';
import { sanitizeTableMath, resetMathJaxLabels } from 'utils/math-table-sanitizer';
import { hasMathBrTag } from 'utils/parse';

export type ScoredEquationBlock = { match: SearchResult; block: EquationBlock };

export interface SuggestParent {
  app: App;
  plugin: LatexReferencer;
  scope: Scope;
  getContext(): Omit<EditorSuggestContext, 'query'> | null;
  setInstructions(instructions: Instruction[]): void;
  getSelectedItem(): EquationBlock;
  getEditor(): Editor;
}

export class ActiveNoteSearchCore {
  app: App;
  plugin: LatexReferencer;
  scope: Scope;
  provider: ActiveNoteEquationProvider;
  private jumpHandler: KeymapEventHandler | null = null;

  constructor(public parent: SuggestParent) {
    this.plugin = parent.plugin;
    this.app = this.plugin.app;
    this.scope = parent.scope;
    this.provider = new ActiveNoteEquationProvider(this.app);
  }

  refreshScope(): void {
    if (this.jumpHandler) {
      this.scope.unregister(this.jumpHandler);
      this.jumpHandler = null;
    }
    this.setScope();
  }

  setScope() {
    this.jumpHandler = this.scope.register([this.plugin.settings.modifierToJump], 'Enter', () => {
      const item = this.parent.getSelectedItem();
      const file = this.app.vault.getAbstractFileByPath(item.$file);
      if (!(file instanceof TFile)) return;
      void openFileAndSelectPosition(
        this.app,
        file,
        item.$pos,
        ...LEAF_OPTION_TO_ARGS[this.plugin.settings.suggestLeafOption]
      );
      if (this.parent instanceof MathSearchModal) this.parent.close();
      return false;
    });

    if (this.plugin.settings.showModifierInstruction) {
      this.parent.setInstructions([
        { command: '↑↓', purpose: 'to navigate' },
        { command: '↵', purpose: 'to insert link' },
        {
          command: `${getModifierNameInPlatform(this.plugin.settings.modifierToJump)} + ↵`,
          purpose: 'to jump'
        }
      ]);
    } else {
      this.parent.setInstructions([]);
    }
  }

  async getUnsortedSuggestions(): Promise<EquationBlock[]> {
    const file = this.app.workspace.getActiveFile();
    const editor = this.parent.getEditor();
    if (file && editor) {
      const content = editor.getValue();
      const localBlocks = this.provider.getEquations(file, content);
      const suppBlocks = await getAllSupplementEquations(this.plugin, file, content);
      return suppBlocks.length > 0 ? [...localBlocks, ...suppBlocks] : localBlocks;
    }
    return [];
  }

  async getSuggestions(query: string): Promise<EquationBlock[]> {
    const blocks = await this.getUnsortedSuggestions();
    const file = this.app.workspace.getActiveFile();
    const editor = this.parent.getEditor();
    let filterAlias: string | null = null;
    let searchPattern = query.trim();

    if (file && editor) {
      const obsitexConfig = parseObsitexConfig(editor.getValue());
      if (obsitexConfig.supplements) {
        for (const alias of Object.values(obsitexConfig.supplements)) {
          if (!alias) continue;
          const aliasLower = alias.toLowerCase();
          const qLower = searchPattern.toLowerCase();
          if (qLower === aliasLower) {
            filterAlias = alias;
            searchPattern = '';
            break;
          } else if (qLower.startsWith(`${aliasLower} `)) {
            filterAlias = alias;
            searchPattern = searchPattern.substring(alias.length).trim();
            break;
          }
        }
      }
    }

    let candidateBlocks = blocks;
    const targetAlias = filterAlias;
    if (targetAlias) {
      const aliasLower = targetAlias.toLowerCase();
      candidateBlocks = blocks.filter(b => b.$supplementAlias?.toLowerCase() === aliasLower);
      if (!searchPattern) {
        return candidateBlocks;
      }
    }

    const callback = (
      this.plugin.settings.searchMethod === 'Fuzzy' ? prepareFuzzySearch : prepareSimpleSearch
    )(searchPattern);
    const results: ScoredEquationBlock[] = [];

    for (const block of candidateBlocks) {
      const searchText = block.$supplementAlias
        ? `${block.$supplementAlias} ${block.$mathText}`
        : block.$mathText;
      const result = callback(searchText);
      if (result) {
        results.push({ match: result, block });
      }
    }

    sortSearchResults(results);
    return results.map(result => result.block);
  }

  renderSuggestion(block: EquationBlock, el: HTMLElement): void {
    const baseEl = el.createDiv();
    const fileObj = this.app.vault.getAbstractFileByPath(block.$file);
    const fileName = fileObj instanceof TFile ? fileObj.basename : block.$file;
    const descText =
      block.$isSupplement && block.$supplementAlias
        ? `[${block.$supplementAlias}] ${fileName} - Line ${block.$position.start + 1}`
        : `Line ${block.$position.start + 1}`;

    const smallEl = baseEl.createEl('small', {
      text: descText,
      cls: 'math-booster-search-item-description'
    });
    if (this.plugin.settings.renderMathInSuggestion) {
      let mathPreview = block.$mathText;
      if (hasMathBrTag(mathPreview) || /&(?:lt|gt);/i.test(mathPreview)) {
        mathPreview = sanitizeTableMath(mathPreview)
          .cleanLatex.replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>');
      }
      resetMathJaxLabels(baseEl.ownerDocument.defaultView);
      const mjxContainerEl = renderMath(mathPreview, true);
      baseEl.insertBefore(mjxContainerEl, smallEl);
    } else {
      const mathTextEl = baseEl.ownerDocument.createElement('div');
      mathTextEl.textContent = block.$mathText;
      baseEl.insertBefore(mathTextEl, smallEl);
    }
  }

  selectSuggestion(item: EquationBlock, _evt: MouseEvent | KeyboardEvent): void {
    void this.selectSuggestionImpl(item);
    void finishRenderMath();
  }

  async selectSuggestionImpl(block: EquationBlock): Promise<void> {
    const context = this.parent.getContext();
    if (!context) return;
    const file = this.app.vault.getAbstractFileByPath(block.$file);
    if (!(file instanceof TFile)) return;
    const cache = this.app.metadataCache.getCache(block.$file);

    const { editor, start, end } = context;
    const activeFile = this.app.workspace.getActiveFile();
    const isLocal = Boolean(activeFile && block.$file === activeFile.path);

    const result = await insertBlockIdIfNotExist(this.plugin, file, cache, block);
    if (result) {
      const { id, lineAdded, charDelta } = result;
      let link: string;
      if (!isLocal && activeFile) {
        const linkpath = this.app.metadataCache.fileToLinktext(file, activeFile.path);
        link = `[[${linkpath}#^${id}]]`;
      } else {
        link = `[[#^${id}]]`;
      }
      const insertText = link + (this.plugin.settings.insertSpace ? ' ' : '');
      const isBeforeCursorLine = isLocal && block.$pos.end.line < start.line;
      const isSameLineBeforeCursor =
        isLocal && block.$pos.end.line === start.line && block.$pos.end.col <= start.ch;
      const lineOffset = isBeforeCursorLine ? lineAdded : 0;
      const chOffset = isSameLineBeforeCursor ? charDelta : 0;
      editor.replaceRange(
        insertText,
        { line: start.line + lineOffset, ch: start.ch + chOffset },
        { line: end.line + lineOffset, ch: end.ch + chOffset }
      );
    } else {
      showNotice(`${this.plugin.manifest.name}: Failed to insert equation ID. Retry again.`, 5000);
    }
  }
}
