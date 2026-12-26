import { Editor, MarkdownFileInfo, MarkdownView, Menu, editorLivePreviewField } from 'obsidian';
import { EditorView } from '@codemirror/view';
import { around } from 'monkey-around';
import type LatexReferencer from '../../main';
import { registerWindowTracker } from '../../utils/cm-utils';
import { isElement, showNotice } from '../../utils/obsidian';
import {
  CellRect,
  LocatedTableBlock,
  TableGridModel,
  countDistinctCellsInRect,
  findAllHtmlTables,
  findAllMarkdownTables,
  findTableAtLine,
  hasMergedCells,
  mergeCellsInGrid,
  resolveMarkdownTableSelectionFromOffsets,
  serializeHtmlTable,
  serializeMarkdownTable,
  unmergeCellInGrid
} from './table-model';

export interface DomCellCoords {
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
}

interface DomTableLayout {
  cellToCoords: Map<HTMLTableCellElement, DomCellCoords>;
  slotToCell: HTMLTableCellElement[][];
  numRows: number;
  numCols: number;
}

interface ActiveTableSelection {
  tableEl: HTMLTableElement;
  rect: CellRect;
}

interface ContextMenuSnapshot {
  tableEl: HTMLTableElement;
  rect: CellRect;
  isMultiCell: boolean;
  clickedCoords: DomCellCoords | null;
  timestamp: number;
}

const SELECTED_CELL_CLASS = 'texcore-table-cell-selected';

/**
 * Builds a 2D coordinate layout map for all cells in a DOM <table>,
 * handling both standard Markdown table widgets and HTML tables with colspan/rowspan.
 */
export function computeDomTableLayout(tableEl: HTMLTableElement): DomTableLayout {
  const cellToCoords = new Map<HTMLTableCellElement, DomCellCoords>();
  const trList = Array.from(tableEl.querySelectorAll('tr')).filter(
    tr => tr.closest('table') === tableEl
  );

  const isNativeTableEditor = tableEl.classList.contains('table-editor');
  const occupied = new Map<string, HTMLTableCellElement>();
  let maxRow = trList.length;
  let maxCol = 0;

  for (let r = 0; r < trList.length; r++) {
    const tr = trList[r];
    let rawCells = Array.from(tr.children).filter(el => {
      const tag = el.tagName.toLowerCase();
      return tag === 'th' || tag === 'td';
    }) as HTMLTableCellElement[];

    if (isNativeTableEditor && rawCells.some(c => c.querySelector('.table-cell-wrapper'))) {
      rawCells = rawCells.filter(c => c.querySelector('.table-cell-wrapper') !== null);
    }

    let c = 0;
    for (const cellEl of rawCells) {
      while (occupied.has(`${r},${c}`)) {
        c++;
      }

      const colspan = Math.max(1, cellEl.colSpan || 1);
      const rowspan = Math.max(1, cellEl.rowSpan || 1);

      const coords: DomCellCoords = {
        row: r,
        col: c,
        rowspan,
        colspan
      };
      cellToCoords.set(cellEl, coords);

      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          occupied.set(`${r + dr},${c + dc}`, cellEl);
        }
      }

      if (r + rowspan > maxRow) {
        maxRow = r + rowspan;
      }
      if (c + colspan > maxCol) {
        maxCol = c + colspan;
      }
      c += colspan;
    }

    while (occupied.has(`${r},${c}`)) {
      c++;
    }
    if (c > maxCol) {
      maxCol = c;
    }
  }

  const slotToCell: HTMLTableCellElement[][] = [];
  for (let r = 0; r < maxRow; r++) {
    const rowArr: HTMLTableCellElement[] = [];
    for (let c = 0; c < maxCol; c++) {
      const cell = occupied.get(`${r},${c}`);
      if (cell) {
        rowArr.push(cell);
      }
    }
    slotToCell.push(rowArr);
  }

  return {
    cellToCoords,
    slotToCell,
    numRows: maxRow,
    numCols: maxCol
  };
}

/**
 * Expands a candidate DOM selection rectangle to enclose any partially overlapped merged cells.
 */
export function expandDomRect(layout: DomTableLayout, rect: CellRect): CellRect {
  let minRow = Math.max(0, Math.min(rect.startRow, rect.endRow));
  let maxRow = Math.min(layout.numRows - 1, Math.max(rect.startRow, rect.endRow));
  let minCol = Math.max(0, Math.min(rect.startCol, rect.endCol));
  let maxCol = Math.min(layout.numCols - 1, Math.max(rect.startCol, rect.endCol));

  let changed = true;
  while (changed) {
    changed = false;
    for (const [, coords] of layout.cellToCoords.entries()) {
      const cMinR = coords.row;
      const cMaxR = coords.row + coords.rowspan - 1;
      const cMinC = coords.col;
      const cMaxC = coords.col + coords.colspan - 1;

      const overlaps = cMinR <= maxRow && cMaxR >= minRow && cMinC <= maxCol && cMaxC >= minCol;
      if (overlaps) {
        if (cMinR < minRow) {
          minRow = cMinR;
          changed = true;
        }
        if (cMaxR > maxRow) {
          maxRow = cMaxR;
          changed = true;
        }
        if (cMinC < minCol) {
          minCol = cMinC;
          changed = true;
        }
        if (cMaxC > maxCol) {
          maxCol = cMaxC;
          changed = true;
        }
      }
    }
  }

  return {
    startRow: minRow,
    endRow: maxRow,
    startCol: minCol,
    endCol: maxCol
  };
}

function countDistinctDomCellsInRect(layout: DomTableLayout, rect: CellRect): number {
  let count = 0;
  for (const [, coords] of layout.cellToCoords.entries()) {
    const cMinR = coords.row;
    const cMaxR = coords.row + coords.rowspan - 1;
    const cMinC = coords.col;
    const cMaxC = coords.col + coords.colspan - 1;
    if (
      cMinR >= rect.startRow &&
      cMaxR <= rect.endRow &&
      cMinC >= rect.startCol &&
      cMaxC <= rect.endCol
    ) {
      count++;
    }
  }
  return count;
}

function isEditableSourceTable(tableEl: HTMLTableElement): boolean {
  if (!tableEl.closest('.markdown-source-view.mod-cm6')) {
    return false;
  }
  return Boolean(
    tableEl.classList.contains('table-editor') ||
    tableEl.classList.contains('texcore-merged-table') ||
    tableEl.closest('.cm-table-widget, .texcore-html-table-widget, .cm-html-embed')
  );
}

function installMenuShowAtMousePatch(onShow: (menu: Menu, evt: MouseEvent) => void): () => void {
  return around(Menu.prototype, {
    showAtMouseEvent(old) {
      return function (this: Menu, evt: MouseEvent) {
        try {
          onShow(this, evt);
        } catch (err) {
          console.error('[TeXcore] Failed to populate table merge menu:', err);
        }
        return old.call(this, evt);
      };
    }
  });
}

export class TableMergeSelectionManager {
  private activeSelection: ActiveTableSelection | null = null;
  private anchorCell: { tableEl: HTMLTableElement; coords: DomCellCoords } | null = null;
  private dragState: {
    tableEl: HTMLTableElement;
    startCoords: DomCellCoords;
    isMultiDragging: boolean;
  } | null = null;
  private contextMenuSnapshot: ContextMenuSnapshot | null = null;
  private decoratedMenus = new WeakSet<Menu>();

  constructor(private plugin: LatexReferencer) {}

  public register(): () => void {
    const cleanupWindows = registerWindowTracker(this.plugin, win => {
      const doc = win.document;

      const onPointerDown = (evt: PointerEvent) => this.handlePointerDown(evt);
      const onPointerMove = (evt: PointerEvent) => this.handlePointerMove(evt);
      const onPointerUp = () => this.handlePointerUp();
      const onKeyDown = (evt: KeyboardEvent) => this.handleKeyDown(evt);
      const onContextMenu = (evt: MouseEvent) => this.handleBubbleContextMenu(evt);

      doc.addEventListener('pointerdown', onPointerDown, true);
      doc.addEventListener('pointermove', onPointerMove, true);
      doc.addEventListener('pointerup', onPointerUp, true);
      doc.addEventListener('keydown', onKeyDown, true);
      doc.addEventListener('contextmenu', onContextMenu, false);

      return () => {
        doc.removeEventListener('pointerdown', onPointerDown, true);
        doc.removeEventListener('pointermove', onPointerMove, true);
        doc.removeEventListener('pointerup', onPointerUp, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        doc.removeEventListener('contextmenu', onContextMenu, false);
      };
    });

    const editorMenuRef = this.plugin.app.workspace.on(
      'editor-menu',
      (menu: Menu, editor: Editor, info: MarkdownView | MarkdownFileInfo) => {
        this.populateEditorMenu(menu, editor, info);
      }
    );

    const uninstallMenuPatch = installMenuShowAtMousePatch((menu, evt) => {
      this.populateFromMouseEvent(menu, evt);
    });

    return () => {
      this.clearVisualSelection();
      cleanupWindows();
      this.plugin.app.workspace.offref(editorMenuRef);
      uninstallMenuPatch();
    };
  }

  public executeMergeCommand(): boolean {
    if (this.activeSelection && this.activeSelection.tableEl.isConnected) {
      return this.applyDomTableMerge(this.activeSelection.tableEl, this.activeSelection.rect);
    }

    const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!activeView) {
      showNotice('Select two or more table cells first to merge them.');
      return false;
    }

    // Check fallback DOM selection in active view
    const tables = activeView.containerEl.querySelectorAll<HTMLTableElement>(
      '.markdown-source-view.mod-cm6 table'
    );
    for (const tableEl of Array.from(tables)) {
      const detected = this.detectFallbackMultiCellSelection(tableEl);
      if (detected) {
        return this.applyDomTableMerge(tableEl, detected);
      }
    }

    // Check Source Mode character selection across Markdown table cells
    const editor = activeView.editor;
    const cm = (editor as unknown as { cm?: EditorView }).cm;
    if (cm) {
      const mainSel = cm.state.selection.main;
      if (!mainSel.empty) {
        const docText = cm.state.doc.toString();
        const startLine = cm.state.doc.lineAt(mainSel.from).number - 1;
        const located = findTableAtLine(docText, startLine, 'markdown');
        if (located) {
          const rect = resolveMarkdownTableSelectionFromOffsets(
            docText,
            located,
            mainSel.from,
            mainSel.to
          );
          if (rect) {
            this.replaceTableWithMergedGrid(cm, located, rect);
            return true;
          }
        }
      }
    }

    showNotice('Select two or more table cells first to merge them.');
    return false;
  }

  private handlePointerDown(evt: PointerEvent) {
    const target = isElement(evt.target) ? evt.target : null;
    if (target?.closest('.menu')) {
      return;
    }

    const cellEl = target?.closest<HTMLTableCellElement>('td, th') ?? null;
    const tableEl = cellEl?.closest<HTMLTableElement>('table') ?? null;
    const validTable = tableEl && isEditableSourceTable(tableEl) ? tableEl : null;

    // Right-click (button 2): preserve multi-cell selection snapshot before bubble handlers run
    if (evt.button === 2) {
      if (validTable) {
        const layout = computeDomTableLayout(validTable);
        const clickedCoords = cellEl ? (layout.cellToCoords.get(cellEl) ?? null) : null;

        if (this.activeSelection && this.activeSelection.tableEl === validTable) {
          this.contextMenuSnapshot = {
            tableEl: validTable,
            rect: this.activeSelection.rect,
            isMultiCell: true,
            clickedCoords,
            timestamp: Date.now()
          };
          this.applyHighlightToTable(validTable, layout, this.activeSelection.rect);
          return;
        }

        const fallbackRect = this.detectFallbackMultiCellSelection(validTable, layout);
        if (fallbackRect) {
          this.contextMenuSnapshot = {
            tableEl: validTable,
            rect: fallbackRect,
            isMultiCell: true,
            clickedCoords,
            timestamp: Date.now()
          };
          return;
        }

        if (clickedCoords) {
          this.contextMenuSnapshot = {
            tableEl: validTable,
            rect: {
              startRow: clickedCoords.row,
              endRow: clickedCoords.row + clickedCoords.rowspan - 1,
              startCol: clickedCoords.col,
              endCol: clickedCoords.col + clickedCoords.colspan - 1
            },
            isMultiCell: false,
            clickedCoords,
            timestamp: Date.now()
          };
        }
      } else {
        this.contextMenuSnapshot = null;
      }
      return;
    }

    if (evt.button !== 0) {
      return;
    }

    if (!validTable || !cellEl) {
      this.clearVisualSelection();
      this.anchorCell = null;
      this.dragState = null;
      return;
    }

    if (cellEl.querySelector('.texcore-inline-cell-input')) {
      return;
    }

    const layout = computeDomTableLayout(validTable);
    const coords = layout.cellToCoords.get(cellEl);
    if (!coords) {
      this.clearVisualSelection();
      return;
    }

    // Shift + Click extends selection from anchor cell
    if (evt.shiftKey && this.anchorCell && this.anchorCell.tableEl === validTable) {
      const candidate: CellRect = {
        startRow: Math.min(this.anchorCell.coords.row, coords.row),
        endRow: Math.max(
          this.anchorCell.coords.row + this.anchorCell.coords.rowspan - 1,
          coords.row + coords.rowspan - 1
        ),
        startCol: Math.min(this.anchorCell.coords.col, coords.col),
        endCol: Math.max(
          this.anchorCell.coords.col + this.anchorCell.coords.colspan - 1,
          coords.col + coords.colspan - 1
        )
      };
      const expanded = expandDomRect(layout, candidate);
      if (countDistinctDomCellsInRect(layout, expanded) >= 2) {
        evt.preventDefault();
        activeDocument.getSelection()?.removeAllRanges();
        this.activeSelection = { tableEl: validTable, rect: expanded };
        this.applyHighlightToTable(validTable, layout, expanded);
        return;
      }
    }

    this.clearVisualSelection();
    this.anchorCell = { tableEl: validTable, coords };
    this.dragState = {
      tableEl: validTable,
      startCoords: coords,
      isMultiDragging: false
    };
  }

  private handlePointerMove(evt: PointerEvent) {
    if (!this.dragState) return;
    if ((evt.buttons & 1) === 0) {
      this.dragState = null;
      return;
    }

    const { tableEl, startCoords } = this.dragState;
    if (!tableEl.isConnected) {
      this.dragState = null;
      return;
    }

    const elAtPoint = activeDocument.elementFromPoint(evt.clientX, evt.clientY);
    const hoveredCell = elAtPoint?.closest<HTMLTableCellElement>('td, th') ?? null;
    if (!hoveredCell || hoveredCell.closest('table') !== tableEl) {
      return;
    }

    const layout = computeDomTableLayout(tableEl);
    const hoverCoords = layout.cellToCoords.get(hoveredCell);
    if (!hoverCoords) return;

    const isDifferentCell =
      hoverCoords.row !== startCoords.row || hoverCoords.col !== startCoords.col;

    if (!isDifferentCell && !this.dragState.isMultiDragging) {
      return;
    }

    if (!isDifferentCell && this.dragState.isMultiDragging) {
      this.clearVisualSelection();
      return;
    }

    this.dragState.isMultiDragging = true;
    activeDocument.getSelection()?.removeAllRanges();

    const candidate: CellRect = {
      startRow: Math.min(startCoords.row, hoverCoords.row),
      endRow: Math.max(
        startCoords.row + startCoords.rowspan - 1,
        hoverCoords.row + hoverCoords.rowspan - 1
      ),
      startCol: Math.min(startCoords.col, hoverCoords.col),
      endCol: Math.max(
        startCoords.col + startCoords.colspan - 1,
        hoverCoords.col + hoverCoords.colspan - 1
      )
    };
    const expanded = expandDomRect(layout, candidate);
    if (countDistinctDomCellsInRect(layout, expanded) >= 2) {
      this.activeSelection = { tableEl, rect: expanded };
      this.applyHighlightToTable(tableEl, layout, expanded);
    }
  }

  private handlePointerUp() {
    this.dragState = null;
  }

  private handleKeyDown(evt: KeyboardEvent) {
    if (evt.key === 'Escape' && this.activeSelection) {
      this.clearVisualSelection();
    }
  }

  private applyHighlightToTable(tableEl: HTMLTableElement, layout: DomTableLayout, rect: CellRect) {
    activeDocument
      .querySelectorAll(`.${SELECTED_CELL_CLASS}`)
      .forEach(el => el.classList.remove(SELECTED_CELL_CLASS));

    for (const [cellEl, coords] of layout.cellToCoords.entries()) {
      const cMinR = coords.row;
      const cMaxR = coords.row + coords.rowspan - 1;
      const cMinC = coords.col;
      const cMaxC = coords.col + coords.colspan - 1;
      if (
        cellEl.closest('table') === tableEl &&
        cMinR >= rect.startRow &&
        cMaxR <= rect.endRow &&
        cMinC >= rect.startCol &&
        cMaxC <= rect.endCol
      ) {
        cellEl.classList.add(SELECTED_CELL_CLASS);
      }
    }
  }

  private clearVisualSelection() {
    this.activeSelection = null;
    activeDocument
      .querySelectorAll(`.${SELECTED_CELL_CLASS}`)
      .forEach(el => el.classList.remove(SELECTED_CELL_CLASS));
  }

  /**
   * Fallback detector for Obsidian's native .table-selection overlay, .is-selected classes,
   * or browser Range selections spanning multiple table cells.
   */
  private detectFallbackMultiCellSelection(
    tableEl: HTMLTableElement,
    precomputedLayout?: DomTableLayout
  ): CellRect | null {
    const layout = precomputedLayout ?? computeDomTableLayout(tableEl);

    // 1. Check cells marked with selection classes
    const classSelectedCells = Array.from(layout.cellToCoords.keys()).filter(
      cell =>
        cell.classList.contains(SELECTED_CELL_CLASS) ||
        cell.classList.contains('is-selected') ||
        cell.classList.contains('selected') ||
        cell.classList.contains('table-cell-selected')
    );
    if (classSelectedCells.length >= 2) {
      return this.boundsFromCells(layout, classSelectedCells);
    }

    // 2. Check Obsidian's .table-selection overlay rectangle inside .table-wrapper
    const wrapper = tableEl.closest('.table-wrapper');
    const selectionOverlay = wrapper?.querySelector<HTMLElement>('.table-selection');
    if (selectionOverlay) {
      const overlayRect = selectionOverlay.getBoundingClientRect();
      if (overlayRect.width > 4 && overlayRect.height > 4) {
        const overlappedCells: HTMLTableCellElement[] = [];
        for (const cellEl of layout.cellToCoords.keys()) {
          const cellRect = cellEl.getBoundingClientRect();
          const ix =
            Math.min(overlayRect.right, cellRect.right) - Math.max(overlayRect.left, cellRect.left);
          const iy =
            Math.min(overlayRect.bottom, cellRect.bottom) - Math.max(overlayRect.top, cellRect.top);
          if (ix > 6 && iy > 6) {
            overlappedCells.push(cellEl);
          }
        }
        if (overlappedCells.length >= 2) {
          return this.boundsFromCells(layout, overlappedCells);
        }
      }
    }

    // 3. Check native DOM Selection spanning two distinct cells in tableEl
    const domSel = activeDocument.getSelection();
    if (domSel && !domSel.isCollapsed && domSel.anchorNode && domSel.focusNode) {
      const anchorEl = isElement(domSel.anchorNode)
        ? domSel.anchorNode
        : domSel.anchorNode.parentElement;
      const focusEl = isElement(domSel.focusNode)
        ? domSel.focusNode
        : domSel.focusNode.parentElement;
      const cellA = anchorEl?.closest<HTMLTableCellElement>('td, th') ?? null;
      const cellB = focusEl?.closest<HTMLTableCellElement>('td, th') ?? null;
      if (
        cellA &&
        cellB &&
        cellA !== cellB &&
        cellA.closest('table') === tableEl &&
        cellB.closest('table') === tableEl
      ) {
        return this.boundsFromCells(layout, [cellA, cellB]);
      }
    }

    return null;
  }

  private boundsFromCells(layout: DomTableLayout, cells: HTMLTableCellElement[]): CellRect | null {
    let minRow = Number.POSITIVE_INFINITY;
    let maxRow = Number.NEGATIVE_INFINITY;
    let minCol = Number.POSITIVE_INFINITY;
    let maxCol = Number.NEGATIVE_INFINITY;

    for (const cell of cells) {
      const coords = layout.cellToCoords.get(cell);
      if (!coords) continue;
      minRow = Math.min(minRow, coords.row);
      maxRow = Math.max(maxRow, coords.row + coords.rowspan - 1);
      minCol = Math.min(minCol, coords.col);
      maxCol = Math.max(maxCol, coords.col + coords.colspan - 1);
    }

    if (!Number.isFinite(minRow) || !Number.isFinite(minCol)) {
      return null;
    }

    const expanded = expandDomRect(layout, {
      startRow: minRow,
      endRow: maxRow,
      startCol: minCol,
      endCol: maxCol
    });
    return countDistinctDomCellsInRect(layout, expanded) >= 2 ? expanded : null;
  }

  private resolveSnapshotForEvent(evt: MouseEvent): ContextMenuSnapshot | null {
    if (this.contextMenuSnapshot && Date.now() - this.contextMenuSnapshot.timestamp < 1000) {
      if (this.contextMenuSnapshot.tableEl.isConnected) {
        return this.contextMenuSnapshot;
      }
    }

    const target = isElement(evt.target) ? evt.target : null;
    const cellEl = target?.closest<HTMLTableCellElement>('td, th') ?? null;
    const tableEl = cellEl?.closest<HTMLTableElement>('table') ?? null;
    if (!tableEl || !isEditableSourceTable(tableEl)) {
      return null;
    }

    const layout = computeDomTableLayout(tableEl);
    const clickedCoords = cellEl ? (layout.cellToCoords.get(cellEl) ?? null) : null;

    if (this.activeSelection && this.activeSelection.tableEl === tableEl) {
      return {
        tableEl,
        rect: this.activeSelection.rect,
        isMultiCell: true,
        clickedCoords,
        timestamp: Date.now()
      };
    }

    const fallback = this.detectFallbackMultiCellSelection(tableEl, layout);
    if (fallback) {
      return {
        tableEl,
        rect: fallback,
        isMultiCell: true,
        clickedCoords,
        timestamp: Date.now()
      };
    }

    if (clickedCoords) {
      return {
        tableEl,
        rect: {
          startRow: clickedCoords.row,
          endRow: clickedCoords.row + clickedCoords.rowspan - 1,
          startCol: clickedCoords.col,
          endCol: clickedCoords.col + clickedCoords.colspan - 1
        },
        isMultiCell: false,
        clickedCoords,
        timestamp: Date.now()
      };
    }

    return null;
  }

  private populateFromMouseEvent(menu: Menu, evt: MouseEvent): boolean {
    if (this.decoratedMenus.has(menu)) {
      return false;
    }

    const snapshot = this.resolveSnapshotForEvent(evt);
    if (!snapshot) {
      return false;
    }

    return this.addTableActionsToMenu(menu, snapshot);
  }

  private populateEditorMenu(menu: Menu, editor: Editor, _info: MarkdownView | MarkdownFileInfo) {
    if (this.decoratedMenus.has(menu)) {
      return;
    }

    if (
      this.contextMenuSnapshot &&
      Date.now() - this.contextMenuSnapshot.timestamp < 800 &&
      this.contextMenuSnapshot.tableEl.isConnected
    ) {
      if (this.addTableActionsToMenu(menu, this.contextMenuSnapshot)) {
        return;
      }
    }

    // Source Mode / Raw Markdown multi-cell selection
    const cm = (editor as unknown as { cm?: EditorView }).cm;
    if (!cm) return;

    const mainSel = cm.state.selection.main;
    if (mainSel.empty) return;

    const docText = cm.state.doc.toString();
    const startLine = cm.state.doc.lineAt(mainSel.from).number - 1;
    const located = findTableAtLine(docText, startLine, 'markdown');
    if (!located) return;

    const rect = resolveMarkdownTableSelectionFromOffsets(
      docText,
      located,
      mainSel.from,
      mainSel.to
    );
    if (!rect) return;

    this.decoratedMenus.add(menu);
    menu.addSeparator();
    menu.addItem(item => {
      item
        .setTitle('Merge cells')
        .setIcon('table-cells-merge')
        .onClick(() => {
          this.replaceTableWithMergedGrid(cm, located, rect);
        });
    });
  }

  private handleBubbleContextMenu(evt: MouseEvent) {
    if (evt.defaultPrevented) {
      return;
    }

    const snapshot = this.resolveSnapshotForEvent(evt);
    if (!snapshot) {
      return;
    }

    const isHtmlWidgetTable =
      snapshot.tableEl.classList.contains('texcore-merged-table') ||
      Boolean(snapshot.tableEl.closest('.texcore-html-table-widget, .cm-html-embed'));

    // Open our own context menu when Obsidian didn't open one (e.g. on rendered HTML table widget or multi-cell selection)
    if (!snapshot.isMultiCell && !isHtmlWidgetTable) {
      return;
    }

    const menu = new Menu();
    const added = this.addTableActionsToMenu(menu, snapshot, isHtmlWidgetTable);
    if (added) {
      evt.preventDefault();
      evt.stopPropagation();
      menu.showAtMouseEvent(evt);
    }
  }

  private addTableActionsToMenu(
    menu: Menu,
    snapshot: ContextMenuSnapshot,
    includeEditHtmlAction = false
  ): boolean {
    const { tableEl, rect, isMultiCell, clickedCoords } = snapshot;
    const resolved = this.locateTableInEditor(tableEl);
    if (!resolved) {
      return false;
    }

    const { editorView, located } = resolved;
    const canMerge = isMultiCell && countDistinctCellsInRect(located.grid, rect) >= 2;
    const canUnmerge =
      located.kind === 'html' &&
      clickedCoords !== null &&
      (clickedCoords.colspan > 1 || clickedCoords.rowspan > 1);
    const canConvertToMd = located.kind === 'html' && !hasMergedCells(located.grid);

    if (!canMerge && !canUnmerge && !canConvertToMd && !includeEditHtmlAction) {
      return false;
    }

    this.decoratedMenus.add(menu);
    menu.addSeparator();

    if (canMerge) {
      menu.addItem(item => {
        item
          .setTitle('Merge cells')
          .setIcon('table-cells-merge')
          .onClick(() => {
            this.clearVisualSelection();
            this.replaceTableWithMergedGrid(editorView, located, rect);
          });
      });
    }

    if (canUnmerge && clickedCoords) {
      menu.addItem(item => {
        item
          .setTitle('Unmerge cells')
          .setIcon('table-cells-split')
          .onClick(() => {
            this.clearVisualSelection();
            const unmerged = unmergeCellInGrid(located.grid, clickedCoords.row, clickedCoords.col);
            this.dispatchGridReplacement(editorView, located, serializeHtmlTable(unmerged));
            showNotice('Unmerged table cells.');
          });
      });
    }

    if (canConvertToMd) {
      menu.addItem(item => {
        item
          .setTitle('Convert table to Markdown')
          .setIcon('table')
          .onClick(() => {
            this.clearVisualSelection();
            const md = serializeMarkdownTable(located.grid);
            this.dispatchGridReplacement(editorView, located, md);
            showNotice('Converted HTML table back to Markdown.');
          });
      });
    }

    if (includeEditHtmlAction && located.kind === 'html') {
      menu.addItem(item => {
        item
          .setTitle('Edit table source')
          .setIcon('code-xml')
          .onClick(() => {
            this.clearVisualSelection();
            editorView.dispatch({
              selection: { anchor: Math.min(located.fromOffset, editorView.state.doc.length) },
              scrollIntoView: true
            });
            editorView.focus();
          });
      });
    }

    return true;
  }

  private applyDomTableMerge(tableEl: HTMLTableElement, rect: CellRect): boolean {
    const resolved = this.locateTableInEditor(tableEl);
    if (!resolved) {
      showNotice('Could not locate the table in the active editor.');
      return false;
    }
    this.clearVisualSelection();
    this.replaceTableWithMergedGrid(resolved.editorView, resolved.located, rect);
    return true;
  }

  private replaceTableWithMergedGrid(
    editorView: EditorView,
    located: LocatedTableBlock,
    rect: CellRect
  ) {
    const mergedGrid: TableGridModel = mergeCellsInGrid(located.grid, rect);
    const htmlOutput = serializeHtmlTable(mergedGrid);
    this.dispatchGridReplacement(editorView, located, htmlOutput);

    if (located.kind === 'markdown') {
      showNotice('Merged selected cells and converted table to HTML.');
    } else {
      showNotice('Merged selected table cells.');
    }
  }

  private dispatchGridReplacement(
    editorView: EditorView,
    located: LocatedTableBlock,
    replacementText: string
  ) {
    const docLength = editorView.state.doc.length;
    const isLivePreview = Boolean(editorView.state.field(editorLivePreviewField, false));
    const atEndOfDoc = located.toOffset >= docLength;
    const insertText = isLivePreview && atEndOfDoc ? `${replacementText}\n` : replacementText;

    // Place cursor outside the HTML table block in Live Preview so it renders immediately
    const nextCursor = isLivePreview
      ? Math.min(
          located.fromOffset + insertText.length,
          located.fromOffset + replacementText.length + 1
        )
      : located.fromOffset;

    editorView.dispatch({
      changes: {
        from: located.fromOffset,
        to: located.toOffset,
        insert: insertText
      },
      selection: {
        anchor: Math.max(0, nextCursor)
      }
    });
  }

  private locateTableInEditor(
    tableEl: HTMLTableElement
  ): { editorView: EditorView; located: LocatedTableBlock } | null {
    let editorView = EditorView.findFromDOM(tableEl);
    if (!editorView) {
      const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
      editorView = (activeView?.editor as unknown as { cm?: EditorView })?.cm ?? null;
    }
    if (!editorView) {
      return null;
    }

    const docText = editorView.state.doc.toString();
    const isMarkdownWidget =
      tableEl.classList.contains('table-editor') || Boolean(tableEl.closest('.cm-table-widget'));
    const preferredKind: 'markdown' | 'html' = isMarkdownWidget ? 'markdown' : 'html';

    const widgetEl =
      tableEl.closest<HTMLElement>(
        '.texcore-html-table-widget, .cm-table-widget, .cm-html-embed'
      ) ?? tableEl;

    // 1. Try stored data-texcore-table-from attribute on HtmlTableWidget
    const storedFrom = widgetEl.dataset.texcoreTableFrom;
    if (storedFrom !== undefined) {
      const parsedFrom = Number(storedFrom);
      if (
        Number.isFinite(parsedFrom) &&
        parsedFrom >= 0 &&
        parsedFrom <= editorView.state.doc.length
      ) {
        const lineZero = editorView.state.doc.lineAt(parsedFrom).number - 1;
        const found = findTableAtLine(docText, lineZero, 'html');
        if (found) {
          return { editorView, located: found };
        }
      }
    }

    // 2. Use CodeMirror's posAtDOM on the widget block
    try {
      const pos = editorView.posAtDOM(widgetEl);
      const clampedPos = Math.max(0, Math.min(pos, editorView.state.doc.length));
      const lineZero = editorView.state.doc.lineAt(clampedPos).number - 1;
      const found = findTableAtLine(docText, lineZero, preferredKind);
      if (found) {
        return { editorView, located: found };
      }
    } catch {
      // Fall through to index matching
    }

    // 3. Fallback: match k-th table widget in editor DOM against k-th parsed table in doc
    if (preferredKind === 'markdown') {
      const allDomMdWidgets = Array.from(editorView.dom.querySelectorAll('.cm-table-widget'));
      const ownerWidget = tableEl.closest('.cm-table-widget');
      const idx = ownerWidget ? allDomMdWidgets.indexOf(ownerWidget) : -1;
      const allMdTables = findAllMarkdownTables(docText);
      if (idx >= 0 && idx < allMdTables.length) {
        return { editorView, located: allMdTables[idx] };
      }
      if (allMdTables.length === 1) {
        return { editorView, located: allMdTables[0] };
      }
    } else {
      const allDomHtmlWidgets = Array.from(
        editorView.dom.querySelectorAll('.texcore-html-table-widget')
      );
      const ownerWidget = tableEl.closest('.texcore-html-table-widget');
      const idx = ownerWidget ? allDomHtmlWidgets.indexOf(ownerWidget) : -1;
      const allHtmlTables = findAllHtmlTables(docText);
      if (idx >= 0 && idx < allHtmlTables.length) {
        return { editorView, located: allHtmlTables[idx] };
      }
      if (allHtmlTables.length === 1) {
        return { editorView, located: allHtmlTables[0] };
      }
    }

    return null;
  }
}
