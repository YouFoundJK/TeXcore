import {
  Component,
  MarkdownPostProcessor,
  MarkdownRenderChild,
  MarkdownRenderer,
  MarkdownView,
  editorInfoField,
  editorLivePreviewField,
  setIcon
} from 'obsidian';
import { EditorSelection, Extension, Prec, RangeSetBuilder, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import type LatexReferencer from '../../main';
import { setCssProps } from '../../utils/obsidian';
import { fixMathInTableElement } from '../../utils/math-table-sanitizer';
import { processInternalLink } from '../../core/linker/reading-view-linker';
import {
  TableGridModel,
  findAllHtmlTables,
  findTableAtLine,
  normalizeMathSegmentsForModel,
  serializeHtmlTable,
  updateCellContentInGrid
} from './table-model';

const UNRENDERED_MD_OR_MATH_RE =
  /(\$\$[\s\S]+?\$\$|\$[^\n$]+?\$|\[\[[^\]]+\]\]|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|`[^`]+`|\*[^*\s][^*]*\*)/;

function selectionAndRangeOverlap(
  selection: EditorSelection,
  rangeFrom: number,
  rangeTo: number
): boolean {
  for (const range of selection.ranges) {
    if (range.from <= rangeTo && range.to >= rangeFrom) {
      return true;
    }
  }
  return false;
}

/**
 * Renders Markdown, MathJax ($...$, $$...$$), and Obsidian WikiLinks / equation references
 * inside a single HTML table cell (<th> or <td>).
 */
export async function renderCellContentIntoElement(
  cellEl: HTMLTableCellElement,
  rawContent: string,
  plugin: LatexReferencer,
  sourcePath: string,
  comp: Component
): Promise<void> {
  const cleaned = normalizeMathSegmentsForModel(rawContent.trim());
  cellEl.empty();
  cellEl.dataset.texcoreCellRendered = 'true';

  if (!cleaned) {
    return;
  }

  const tempDiv = activeDocument.createElement('div');
  await MarkdownRenderer.render(plugin.app, cleaned, tempDiv, sourcePath, comp);

  if (
    tempDiv.children.length === 1 &&
    tempDiv.firstElementChild &&
    tempDiv.firstElementChild.tagName.toLowerCase() === 'p'
  ) {
    const pEl = tempDiv.firstElementChild;
    while (pEl.firstChild) {
      cellEl.appendChild(pEl.firstChild);
    }
  } else {
    while (tempDiv.firstChild) {
      const child = tempDiv.firstChild;
      cellEl.appendChild(child);
      if (child.instanceOf(HTMLElement) && child.tagName.toLowerCase() === 'p') {
        setCssProps(child, {
          'margin-top': '0',
          'margin-bottom': '0'
        });
      }
    }
  }

  fixMathInTableElement(cellEl);

  const links = cellEl.querySelectorAll<HTMLAnchorElement>('a.internal-link');
  links.forEach(link => {
    const dataHref = link.getAttribute('data-href');
    if (dataHref && dataHref.includes('#^eq-')) {
      link.classList.remove('math-link-processed');
      if (sourcePath) {
        processInternalLink(link, plugin, sourcePath);
      }
    }
  });
}

function extractTextOutsideRenderedNodes(root: HTMLElement): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? '');
      return;
    }
    if (node.instanceOf(HTMLElement)) {
      const tag = node.tagName.toLowerCase();
      if (
        tag === 'code' ||
        tag === 'pre' ||
        tag === 'a' ||
        tag === 'mjx-container' ||
        node.classList.contains('math')
      ) {
        return;
      }
      for (const child of Array.from(node.childNodes)) {
        walk(child);
      }
    }
  };
  walk(root);
  return parts.join('');
}

function resolveFallbackSourcePath(node: HTMLElement, plugin: LatexReferencer): string {
  const leaves = plugin.app.workspace.getLeavesOfType('markdown');
  for (const leaf of leaves) {
    if (leaf.view.containerEl.contains(node)) {
      const path = (leaf.view as MarkdownView).file?.path;
      if (path) return path;
    }
  }
  return plugin.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path ?? '';
}

/**
 * Enhances raw HTML <table> elements in Reading View, PDF Export, Callouts, or Row Layouts
 * so that Markdown formatting, LaTeX math, and equation links inside <th>/<td> render properly.
 */
export async function enhanceHtmlTablesInContainer(
  container: HTMLElement,
  plugin: LatexReferencer,
  sourcePath?: string,
  parentComp?: Component
): Promise<void> {
  const tables: HTMLTableElement[] = [];
  if (container.instanceOf(HTMLTableElement)) {
    tables.push(container);
  }
  container.querySelectorAll('table').forEach(t => tables.push(t));

  if (tables.length === 0) return;

  const resolvedPath = sourcePath ?? resolveFallbackSourcePath(container, plugin);
  const tasks: Promise<void>[] = [];

  for (const tableEl of tables) {
    if (
      tableEl.classList.contains('table-editor') ||
      tableEl.classList.contains('texcore-merged-table') ||
      tableEl.dataset.texcoreHtmlRendered === 'true'
    ) {
      continue;
    }

    if (tableEl.querySelector('[colspan], [rowspan]')) {
      tableEl.classList.add('texcore-enhanced-html-table');
    }

    const cells = Array.from(tableEl.querySelectorAll<HTMLTableCellElement>('th, td')).filter(
      cell => cell.closest('table') === tableEl
    );

    const cellsToRender: { cell: HTMLTableCellElement; rawHtml: string }[] = [];
    for (const cell of cells) {
      if (cell.dataset.texcoreCellRendered === 'true') continue;
      const unrenderedText = extractTextOutsideRenderedNodes(cell);
      const rawInner = cell.innerHTML.trim();
      if (
        UNRENDERED_MD_OR_MATH_RE.test(unrenderedText) ||
        UNRENDERED_MD_OR_MATH_RE.test(rawInner)
      ) {
        cellsToRender.push({ cell, rawHtml: rawInner });
      }
    }

    if (cellsToRender.length > 0) {
      tableEl.dataset.texcoreHtmlRendered = 'true';
      tableEl.classList.add('texcore-enhanced-html-table');

      let comp = parentComp;
      if (!comp) {
        const childComp = new MarkdownRenderChild(tableEl);
        childComp.load();
        comp = childComp;
      }

      for (const { cell, rawHtml } of cellsToRender) {
        tasks.push(renderCellContentIntoElement(cell, rawHtml, plugin, resolvedPath, comp));
      }
    }
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

/**
 * Reading View & PDF Export post-processor for HTML tables (including merged-cell tables).
 */
export const createHtmlTablePostProcessor = (plugin: LatexReferencer): MarkdownPostProcessor => {
  return (el, ctx) => {
    if (el.tagName.toLowerCase() !== 'table' && !el.querySelector('table')) {
      return;
    }

    const comp = new MarkdownRenderChild(el);
    ctx.addChild(comp);

    const promise = enhanceHtmlTablesInContainer(el, plugin, ctx.sourcePath, comp);
    const ctxWithPromises = ctx as unknown as { promises?: Promise<unknown>[] };
    if (Array.isArray(ctxWithPromises.promises)) {
      ctxWithPromises.promises.push(promise);
    }
  };
};

function findRowLayoutRanges(lines: string[]): { startLine: number; endLine: number }[] {
  const ranges: { startLine: number; endLine: number }[] = [];
  let inRow = false;
  let startLine = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!inRow) {
      if (trimmed.startsWith(';;;row')) {
        inRow = true;
        startLine = i;
      }
    } else if (trimmed === ';;;') {
      ranges.push({ startLine, endLine: i });
      inRow = false;
      startLine = -1;
    }
  }

  return ranges;
}

class HtmlTableWidget extends WidgetType {
  private components: MarkdownRenderChild[] = [];

  constructor(
    public plugin: LatexReferencer,
    public sourcePath: string,
    public rawHtml: string,
    public grid: TableGridModel,
    public fromOffset: number,
    public toOffset: number
  ) {
    super();
  }

  eq(other: HtmlTableWidget): boolean {
    return (
      this.rawHtml === other.rawHtml &&
      this.sourcePath === other.sourcePath &&
      this.fromOffset === other.fromOffset &&
      this.toOffset === other.toOffset
    );
  }

  toDOM(): HTMLElement {
    const containerEl = activeDocument.createElement('div');
    containerEl.className = 'cm-embed-block markdown-rendered texcore-html-table-widget';
    containerEl.dataset.texcoreTableFrom = String(this.fromOffset);
    containerEl.dataset.texcoreTableTo = String(this.toOffset);

    const editBtn = containerEl.createDiv({
      cls: 'edit-block-button texcore-html-table-edit-btn',
      attr: {
        'aria-label': 'Edit table source',
        role: 'button',
        tabindex: '0'
      }
    });
    setIcon(editBtn, 'code-2');

    const jumpToSource = (evt: Event) => {
      evt.preventDefault();
      evt.stopPropagation();
      const view = EditorView.findFromDOM(containerEl);
      if (view) {
        const pos = Math.min(this.fromOffset, view.state.doc.length);
        view.dispatch({
          selection: { anchor: pos },
          scrollIntoView: true
        });
        view.focus();
      }
    };

    editBtn.addEventListener('click', jumpToSource);
    editBtn.addEventListener('keydown', evt => {
      if (evt.key === 'Enter' || evt.key === ' ') {
        jumpToSource(evt);
      }
    });

    const tableWrapper = containerEl.createDiv({ cls: 'table-wrapper' });
    const tableEl = tableWrapper.createEl('table', { cls: 'texcore-merged-table' });

    const comp = new MarkdownRenderChild(containerEl);
    comp.load();
    this.components.push(comp);

    for (let r = 0; r < this.grid.numRows; r++) {
      const trEl = tableEl.createEl('tr');
      for (let c = 0; c < this.grid.numCols; c++) {
        const slot = this.grid.slots[r][c];
        if (slot.anchorRow !== r || slot.anchorCol !== c) {
          continue;
        }

        const { cell } = slot;
        const tag = cell.isHeader ? 'th' : 'td';
        const cellEl = trEl.createEl(tag);
        if (cell.colspan > 1) {
          cellEl.colSpan = cell.colspan;
        }
        if (cell.rowspan > 1) {
          cellEl.rowSpan = cell.rowspan;
        }
        if (cell.align) {
          setCssProps(cellEl, { 'text-align': cell.align });
        }

        cellEl.dataset.gridRow = String(r);
        cellEl.dataset.gridCol = String(c);
        cellEl.dataset.gridRowspan = String(cell.rowspan);
        cellEl.dataset.gridColspan = String(cell.colspan);

        void renderCellContentIntoElement(cellEl, cell.content, this.plugin, this.sourcePath, comp);

        cellEl.addEventListener('dblclick', evt => {
          evt.preventDefault();
          evt.stopPropagation();
          this.openInlineCellEditor(containerEl, cellEl, r, c, cell.content, comp);
        });
      }
    }

    return containerEl;
  }

  private openInlineCellEditor(
    containerEl: HTMLElement,
    cellEl: HTMLTableCellElement,
    row: number,
    col: number,
    initialContent: string,
    comp: Component
  ) {
    if (cellEl.querySelector('.texcore-inline-cell-input')) {
      return;
    }

    cellEl.empty();
    const textarea = activeDocument.createElement('textarea');
    textarea.className = 'texcore-inline-cell-input';
    textarea.value = initialContent;
    textarea.rows = Math.max(1, initialContent.split(/\r?\n|<br\s*\/?>/i).length);
    cellEl.appendChild(textarea);

    let finished = false;
    const cancel = () => {
      if (finished) return;
      finished = true;
      void renderCellContentIntoElement(cellEl, initialContent, this.plugin, this.sourcePath, comp);
    };

    const commit = () => {
      if (finished) return;
      finished = true;
      const newVal = textarea.value;
      if (newVal.trim() === initialContent.trim()) {
        void renderCellContentIntoElement(
          cellEl,
          initialContent,
          this.plugin,
          this.sourcePath,
          comp
        );
        return;
      }

      const view = EditorView.findFromDOM(containerEl);
      if (!view) {
        void renderCellContentIntoElement(
          cellEl,
          initialContent,
          this.plugin,
          this.sourcePath,
          comp
        );
        return;
      }

      const docText = view.state.doc.toString();
      let pos: number;
      try {
        pos = view.posAtDOM(containerEl);
      } catch {
        pos = Math.min(this.fromOffset, view.state.doc.length);
      }
      const lineZero = view.state.doc.lineAt(Math.min(pos, view.state.doc.length)).number - 1;
      const located = findTableAtLine(docText, lineZero, 'html');
      if (!located) {
        void renderCellContentIntoElement(
          cellEl,
          initialContent,
          this.plugin,
          this.sourcePath,
          comp
        );
        return;
      }

      const updatedGrid = updateCellContentInGrid(located.grid, row, col, newVal);
      const updatedHtml = serializeHtmlTable(updatedGrid);
      const nextCursor = Math.min(
        view.state.doc.length + (updatedHtml.length - (located.toOffset - located.fromOffset)),
        located.fromOffset + updatedHtml.length + 1
      );

      view.dispatch({
        changes: {
          from: located.fromOffset,
          to: located.toOffset,
          insert: updatedHtml
        },
        selection: {
          anchor: Math.max(0, nextCursor)
        }
      });
    };

    textarea.addEventListener('mousedown', e => e.stopPropagation());
    textarea.addEventListener('pointerdown', e => e.stopPropagation());
    textarea.addEventListener('click', e => e.stopPropagation());

    textarea.addEventListener('keydown', evt => {
      evt.stopPropagation();
      if (evt.key === 'Escape') {
        evt.preventDefault();
        cancel();
      } else if (evt.key === 'Enter' && !evt.shiftKey) {
        evt.preventDefault();
        commit();
      } else if (evt.key === 'Enter' && evt.shiftKey) {
        evt.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const val = textarea.value;
        textarea.value = `${val.slice(0, start)}<br>${val.slice(end)}`;
        textarea.selectionStart = start + 4;
        textarea.selectionEnd = start + 4;
      }
    });

    textarea.addEventListener('blur', () => {
      commit();
    });

    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.select();
    });
  }

  destroy(): void {
    this.components.forEach(c => c.unload());
    this.components = [];
  }
}

let htmlTableField: StateField<DecorationSet> | null = null;
let activeTablePlugin: LatexReferencer | null = null;

function getHtmlTableField(plugin: LatexReferencer): StateField<DecorationSet> {
  activeTablePlugin = plugin;
  if (!htmlTableField) {
    htmlTableField = StateField.define<DecorationSet>({
      create() {
        return Decoration.none;
      },
      update(decorations, tr) {
        if (!tr.docChanged && tr.selection === undefined) {
          return decorations;
        }

        const { state } = tr;
        const livePreview = state.field(editorLivePreviewField, false);
        if (!livePreview) {
          return Decoration.none;
        }

        const info = state.field(editorInfoField, false);
        const sourcePath = info?.file?.path ?? '';

        const docText = state.doc.toString();
        if (!docText.includes('<table') && !docText.includes('<TABLE')) {
          return Decoration.none;
        }

        const htmlTables = findAllHtmlTables(docText);
        if (htmlTables.length === 0) {
          return Decoration.none;
        }

        const lines = docText.split(/\r?\n/);
        const rowLayoutRanges = findRowLayoutRanges(lines);

        const builder = new RangeSetBuilder<Decoration>();
        for (const table of htmlTables) {
          // Skip tables inside callouts/blockquotes (Obsidian's callout widget handles outer block)
          if (table.linePrefix.length > 0) {
            continue;
          }

          // Skip tables inside ;;;row ... ;;; layout blocks (RowLayoutWidget handles outer block)
          const insideRowLayout = rowLayoutRanges.some(
            r => table.startLine >= r.startLine && table.endLine <= r.endLine
          );
          if (insideRowLayout) {
            continue;
          }

          if (!selectionAndRangeOverlap(state.selection, table.fromOffset, table.toOffset)) {
            const rawSlice = docText.slice(table.fromOffset, table.toOffset);
            builder.add(
              table.fromOffset,
              table.toOffset,
              Decoration.replace({
                widget: new HtmlTableWidget(
                  activeTablePlugin || plugin,
                  sourcePath,
                  rawSlice,
                  table.grid,
                  table.fromOffset,
                  table.toOffset
                ),
                block: true
              })
            );
          }
        }

        return builder.finish();
      },
      provide(field) {
        return EditorView.decorations.from(field);
      }
    });
  }
  return htmlTableField;
}

export const createLivePreviewHtmlTablePlugin = (plugin: LatexReferencer): Extension => {
  return Prec.highest(getHtmlTableField(plugin));
};
