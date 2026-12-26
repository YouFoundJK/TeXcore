import { sanitizeTableMath } from '../../utils/math-table-sanitizer';
import { cleanMathBrTags, hasMathBrTag } from '../../utils/parse';

export type CellAlign = 'left' | 'center' | 'right' | null;

export interface TableCellModel {
  content: string;
  isHeader: boolean;
  colspan: number;
  rowspan: number;
  align: CellAlign;
}

export interface GridSlot {
  anchorRow: number;
  anchorCol: number;
  cell: TableCellModel;
}

export interface TableGridModel {
  numRows: number;
  numCols: number;
  slots: GridSlot[][];
  linePrefix: string;
}

export interface CellRect {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
}

export interface LocatedTableBlock {
  kind: 'markdown' | 'html';
  startLine: number;
  endLine: number;
  fromOffset: number;
  toOffset: number;
  linePrefix: string;
  grid: TableGridModel;
}

const BLOCKQUOTE_PREFIX_RE = /^(\s*(?:>\s*)+)/;

/**
 * Extract common blockquote/callout prefix (e.g. "> ") shared by all given lines.
 */
export function extractCommonBlockquotePrefix(lines: string[]): {
  prefix: string;
  strippedLines: string[];
} {
  if (lines.length === 0) {
    return { prefix: '', strippedLines: [] };
  }

  const matches = lines.map(line => {
    const m = BLOCKQUOTE_PREFIX_RE.exec(line);
    return m ? m[1] : '';
  });

  if (matches.some(p => p.length === 0)) {
    return { prefix: '', strippedLines: [...lines] };
  }

  // Use shortest prefix length by '>' depth
  let shortest = matches[0];
  for (const m of matches) {
    if (m.length < shortest.length) {
      shortest = m;
    }
  }

  const depth = (shortest.match(/>/g) || []).length;
  if (depth === 0) {
    return { prefix: '', strippedLines: [...lines] };
  }

  const stripDepthRegex = new RegExp(`^\\s*(?:>\\s*){${depth}}`);
  const strippedLines = lines.map(l => l.replace(stripDepthRegex, ''));
  return { prefix: shortest, strippedLines };
}

/**
 * Splits a single Markdown table row into raw trimmed cell strings.
 * Respects escaped pipes (\|), inline code spans (`...`), math spans ($...$, $$...$$),
 * and wikilinks ([[...]]).
 */
export function splitMarkdownTableRow(rawLine: string): string[] {
  let line = rawLine.trim();
  if (!line) return [];

  if (line.startsWith('|')) {
    line = line.slice(1);
  }

  // Strip trailing pipe only if it is not escaped by an odd number of backslashes
  if (line.endsWith('|')) {
    let backslashes = 0;
    for (let i = line.length - 2; i >= 0 && line[i] === '\\'; i--) {
      backslashes++;
    }
    if (backslashes % 2 === 0) {
      line = line.slice(0, -1);
    }
  }

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let codeTicks = 0;
  let inMath: 'none' | 'inline' | 'display' = 'none';
  let wikiDepth = 0;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    // Escaped character
    if (ch === '\\' && i + 1 < line.length) {
      const next = line[i + 1];
      if (next === '|' && !inCode && inMath === 'none') {
        current += '|';
        i++;
        continue;
      }
      current += ch + next;
      i++;
      continue;
    }

    // Backtick code spans
    if (ch === '`' && inMath === 'none') {
      let ticks = 1;
      while (i + ticks < line.length && line[i + ticks] === '`') {
        ticks++;
      }
      current += line.slice(i, i + ticks);
      i += ticks - 1;
      if (!inCode) {
        inCode = true;
        codeTicks = ticks;
      } else if (ticks === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      continue;
    }

    if (!inCode) {
      // Math spans
      if (ch === '$') {
        const isDouble = i + 1 < line.length && line[i + 1] === '$';
        if (isDouble) {
          current += '$$';
          i++;
          if (inMath === 'none') {
            inMath = 'display';
          } else if (inMath === 'display') {
            inMath = 'none';
          }
          continue;
        } else {
          current += '$';
          if (inMath === 'none') {
            inMath = 'inline';
          } else if (inMath === 'inline') {
            inMath = 'none';
          }
          continue;
        }
      }

      // WikiLinks [[...]]
      if (inMath === 'none') {
        if (ch === '[' && i + 1 < line.length && line[i + 1] === '[') {
          wikiDepth++;
          current += '[[';
          i++;
          continue;
        }
        if (ch === ']' && i + 1 < line.length && line[i + 1] === ']' && wikiDepth > 0) {
          wikiDepth--;
          current += ']]';
          i++;
          continue;
        }
      }

      // Cell separator pipe
      if (ch === '|' && inMath === 'none' && wikiDepth === 0) {
        cells.push(current.trim());
        current = '';
        continue;
      }
    }

    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

/**
 * Checks whether a line is a valid GFM Markdown table delimiter row (e.g. | :--- | :---: | ---: |).
 */
export function isMarkdownDelimiterRow(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed.includes('|')) {
    return false;
  }
  const cells = splitMarkdownTableRow(trimmed);
  if (cells.length === 0) {
    return false;
  }
  return cells.every(cell => /^:?-{1,}:?$/.test(cell.trim()));
}

/**
 * Checks whether a line can belong to a Markdown table row.
 */
export function isPotentialMarkdownTableRow(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed || !trimmed.includes('|')) {
    return false;
  }
  if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
    return false;
  }
  return true;
}

/**
 * Extracts column alignments from a Markdown table delimiter row.
 */
export function parseMarkdownAlignments(delimiterLine: string): CellAlign[] {
  const cells = splitMarkdownTableRow(delimiterLine);
  return cells.map(raw => {
    const c = raw.trim();
    const startsColon = c.startsWith(':');
    const endsColon = c.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (endsColon) return 'right';
    if (startsColon) return 'left';
    return null;
  });
}

/**
 * Parses an array of Markdown table lines into a normalized 2D TableGridModel.
 */
export function parseMarkdownTableLines(rawLines: string[]): TableGridModel | null {
  if (rawLines.length < 2) {
    return null;
  }

  const { prefix, strippedLines } = extractCommonBlockquotePrefix(rawLines);
  if (!isPotentialMarkdownTableRow(strippedLines[0]) || !isMarkdownDelimiterRow(strippedLines[1])) {
    return null;
  }

  const headerTexts = splitMarkdownTableRow(strippedLines[0]);
  const alignments = parseMarkdownAlignments(strippedLines[1]);
  const bodyRowsTexts = strippedLines.slice(2).map(line => splitMarkdownTableRow(line));

  const numCols = Math.max(
    headerTexts.length,
    alignments.length,
    ...bodyRowsTexts.map(r => r.length)
  );
  if (numCols === 0) {
    return null;
  }

  const allRowTexts = [headerTexts, ...bodyRowsTexts];
  const numRows = allRowTexts.length;
  const slots: GridSlot[][] = [];

  for (let r = 0; r < numRows; r++) {
    const rowSlots: GridSlot[] = [];
    const rowTexts = allRowTexts[r];
    const isHeader = r === 0;
    for (let c = 0; c < numCols; c++) {
      const cell: TableCellModel = {
        content: rowTexts[c] ?? '',
        isHeader,
        colspan: 1,
        rowspan: 1,
        align: alignments[c] ?? null
      };
      rowSlots.push({
        anchorRow: r,
        anchorCol: c,
        cell
      });
    }
    slots.push(rowSlots);
  }

  return {
    numRows,
    numCols,
    slots,
    linePrefix: prefix
  };
}

/**
 * Decodes HTML entities inside math segments ($...$ and $$...$$) so math source stays pure LaTeX.
 */

// Re-check statelessly to avoid stateful `/g` `.test()` bugs.
export function normalizeMathSegmentsForModel(input: string): string {
  if (!input.includes('$')) return input;

  return transformMathSegments(input, (mathBody, isDisplay) => {
    let decoded = mathBody.replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');

    if (isDisplay && hasMathBrTag(decoded)) {
      const sanitized = sanitizeTableMath(decoded);
      if (sanitized.cleanLatex) {
        decoded = sanitized.cleanLatex;
      }
    } else if (hasMathBrTag(decoded)) {
      decoded = cleanMathBrTags(decoded).trim();
    }

    return isDisplay ? `$$${decoded}$$` : `$${decoded}$`;
  });
}

/**
 * Prepares cell content for safe embedding inside HTML <th>/<td> tags:
 * - Cleans <br> artifacts inside $$...$$ display math
 * - Escapes bare < and > inside $...$ / $$...$$ math so HTML5 parsers never treat "$i<j$" as a tag "<j>"
 */
export function formatCellContentForHtml(content: string): string {
  const normalized = normalizeMathSegmentsForModel(content.trim());
  if (!normalized.includes('$')) {
    return normalized;
  }

  return transformMathSegments(normalized, (mathBody, isDisplay) => {
    const escapedMath = mathBody.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return isDisplay ? `$$${escapedMath}$$` : `$${escapedMath}$`;
  });
}

function transformMathSegments(
  text: string,
  fn: (mathBody: string, isDisplay: boolean) => string
): string {
  let result = '';
  let i = 0;
  let inCode = false;
  let codeTicks = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === '\\' && i + 1 < text.length) {
      result += ch + text[i + 1];
      i += 2;
      continue;
    }

    if (ch === '`') {
      let ticks = 1;
      while (i + ticks < text.length && text[i + ticks] === '`') {
        ticks++;
      }
      result += text.slice(i, i + ticks);
      i += ticks;
      if (!inCode) {
        inCode = true;
        codeTicks = ticks;
      } else if (ticks === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      continue;
    }

    if (!inCode && ch === '$') {
      const isDisplay = i + 1 < text.length && text[i + 1] === '$';
      const delim = isDisplay ? '$$' : '$';
      const startBody = i + delim.length;

      // For inline $...$, match Pandoc/Obsidian rules: opener cannot be followed by whitespace,
      // closer cannot be preceded by whitespace, and inline math does not cross newlines.
      if (!isDisplay && (startBody >= text.length || /\s/.test(text[startBody]))) {
        result += ch;
        i++;
        continue;
      }

      let endIdx = -1;

      for (let j = startBody; j < text.length; j++) {
        if (text[j] === '\\' && j + 1 < text.length) {
          j++;
          continue;
        }
        if (isDisplay) {
          if (text[j] === '$' && j + 1 < text.length && text[j + 1] === '$') {
            endIdx = j;
            break;
          }
        } else {
          if (text[j] === '\n' || text[j] === '\r') {
            break;
          }
          if (text[j] === '$') {
            // Closer cannot be preceded by whitespace, nor followed by a digit (currency).
            if (j > startBody && !/\s/.test(text[j - 1])) {
              endIdx = j;
              break;
            }
          }
        }
      }

      if (endIdx !== -1) {
        const mathBody = text.slice(startBody, endIdx);
        result += fn(mathBody, isDisplay);
        i = endIdx + delim.length;
        continue;
      }
    }

    result += ch;
    i++;
  }

  return result;
}

/**
 * Parses an HTML <table>...</table> string into a normalized 2D TableGridModel,
 * accurately resolving colspan and rowspan occupancy.
 */
export function parseHtmlTable(rawHtml: string): TableGridModel | null {
  const rawLines = rawHtml.split(/\r?\n/);
  const { prefix, strippedLines } = extractCommonBlockquotePrefix(rawLines);
  const cleanHtml = strippedLines.join('\n').trim();
  if (!/<table\b/i.test(cleanHtml)) {
    return null;
  }

  // Pre-protect bare '<' and '>' inside $...$ / $$...$$ before DOMParser runs
  const safeHtml = transformMathSegments(cleanHtml, (mathBody, isDisplay) => {
    const cleaned = hasMathBrTag(mathBody)
      ? isDisplay
        ? sanitizeTableMath(mathBody).cleanLatex || mathBody
        : cleanMathBrTags(mathBody)
      : mathBody;
    const escaped = cleaned
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return isDisplay ? `$$${escaped}$$` : `$${escaped}$`;
  });

  const parser = new DOMParser();
  const doc = parser.parseFromString(safeHtml, 'text/html');
  const tableEl = doc.querySelector('table');
  if (!tableEl) {
    return null;
  }

  // Only collect rows belonging directly to this top-level table (avoid nested tables if any)
  const trList = Array.from(tableEl.querySelectorAll('tr')).filter(
    tr => tr.closest('table') === tableEl
  );
  if (trList.length === 0) {
    return null;
  }

  const occupied = new Map<string, GridSlot>();
  let maxRow = trList.length;
  let maxCol = 0;

  for (let r = 0; r < trList.length; r++) {
    const tr = trList[r];
    let c = 0;
    const cellEls = Array.from(tr.children).filter(el => {
      const tag = el.tagName.toLowerCase();
      return tag === 'th' || tag === 'td';
    }) as HTMLTableCellElement[];

    for (const cellEl of cellEls) {
      while (occupied.has(`${r},${c}`)) {
        c++;
      }

      const colspan = Math.max(1, parseInt(cellEl.getAttribute('colspan') || '1', 10) || 1);
      const rowspan = Math.max(1, parseInt(cellEl.getAttribute('rowspan') || '1', 10) || 1);
      const isHeader = cellEl.tagName.toLowerCase() === 'th';

      let align: CellAlign = null;
      const textAlign = (cellEl.style?.textAlign || cellEl.getAttribute('align') || '')
        .trim()
        .toLowerCase();
      if (textAlign === 'left' || textAlign === 'center' || textAlign === 'right') {
        align = textAlign;
      }

      const rawInner = normalizeMathSegmentsForModel(cellEl.innerHTML.trim());
      const cellModel: TableCellModel = {
        content: rawInner,
        isHeader,
        colspan,
        rowspan,
        align
      };

      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          occupied.set(`${r + dr},${c + dc}`, {
            anchorRow: r,
            anchorCol: c,
            cell: cellModel
          });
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

  if (maxCol === 0) {
    return null;
  }

  const slots: GridSlot[][] = [];
  for (let r = 0; r < maxRow; r++) {
    const rowSlots: GridSlot[] = [];
    for (let c = 0; c < maxCol; c++) {
      const existing = occupied.get(`${r},${c}`);
      if (existing) {
        rowSlots.push(existing);
      } else {
        const filler: TableCellModel = {
          content: '',
          isHeader: false,
          colspan: 1,
          rowspan: 1,
          align: null
        };
        rowSlots.push({
          anchorRow: r,
          anchorCol: c,
          cell: filler
        });
      }
    }
    slots.push(rowSlots);
  }

  return {
    numRows: maxRow,
    numCols: maxCol,
    slots,
    linePrefix: prefix
  };
}

/**
 * Deep-clones a TableGridModel preserving shared cell references per anchor slot.
 */
export function cloneTableGrid(grid: TableGridModel): TableGridModel {
  const anchorCells = new Map<string, TableCellModel>();
  for (let r = 0; r < grid.numRows; r++) {
    for (let c = 0; c < grid.numCols; c++) {
      const slot = grid.slots[r][c];
      const key = `${slot.anchorRow},${slot.anchorCol}`;
      if (!anchorCells.has(key)) {
        anchorCells.set(key, { ...slot.cell });
      }
    }
  }

  const slots: GridSlot[][] = [];
  for (let r = 0; r < grid.numRows; r++) {
    const rowSlots: GridSlot[] = [];
    for (let c = 0; c < grid.numCols; c++) {
      const slot = grid.slots[r][c];
      const key = `${slot.anchorRow},${slot.anchorCol}`;
      const clonedCell = anchorCells.get(key) ?? { ...slot.cell };
      rowSlots.push({
        anchorRow: slot.anchorRow,
        anchorCol: slot.anchorCol,
        cell: clonedCell
      });
    }
    slots.push(rowSlots);
  }

  return {
    numRows: grid.numRows,
    numCols: grid.numCols,
    slots,
    linePrefix: grid.linePrefix
  };
}

/**
 * Expands a candidate selection rectangle so any partially overlapped merged cells
 * are fully enclosed by the resulting rectangle.
 */
export function expandRectToMergedBounds(grid: TableGridModel, rect: CellRect): CellRect {
  let minRow = Math.max(0, Math.min(rect.startRow, rect.endRow));
  let maxRow = Math.min(grid.numRows - 1, Math.max(rect.startRow, rect.endRow));
  let minCol = Math.max(0, Math.min(rect.startCol, rect.endCol));
  let maxCol = Math.min(grid.numCols - 1, Math.max(rect.startCol, rect.endCol));

  let changed = true;
  while (changed) {
    changed = false;
    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const slot = grid.slots[r]?.[c];
        if (!slot) continue;
        const cellMinRow = slot.anchorRow;
        const cellMaxRow = Math.min(grid.numRows - 1, slot.anchorRow + slot.cell.rowspan - 1);
        const cellMinCol = slot.anchorCol;
        const cellMaxCol = Math.min(grid.numCols - 1, slot.anchorCol + slot.cell.colspan - 1);

        if (cellMinRow < minRow) {
          minRow = cellMinRow;
          changed = true;
        }
        if (cellMaxRow > maxRow) {
          maxRow = cellMaxRow;
          changed = true;
        }
        if (cellMinCol < minCol) {
          minCol = cellMinCol;
          changed = true;
        }
        if (cellMaxCol > maxCol) {
          maxCol = cellMaxCol;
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

/**
 * Counts how many distinct cells exist inside the expanded selection rectangle.
 */
export function countDistinctCellsInRect(grid: TableGridModel, rect: CellRect): number {
  if (grid.numRows === 0 || grid.numCols === 0) return 0;
  const expanded = expandRectToMergedBounds(grid, rect);
  const seen = new Set<string>();
  for (let r = expanded.startRow; r <= expanded.endRow; r++) {
    for (let c = expanded.startCol; c <= expanded.endCol; c++) {
      const slot = grid.slots[r]?.[c];
      if (slot) {
        seen.add(`${slot.anchorRow},${slot.anchorCol}`);
      }
    }
  }
  return seen.size;
}

/**
 * Merges all cells inside `rect` into a single cell with appropriate colspan and rowspan.
 * Preserves non-empty cell contents cleanly without introducing extra blank separators.
 */
export function mergeCellsInGrid(grid: TableGridModel, rect: CellRect): TableGridModel {
  const next = cloneTableGrid(grid);
  if (next.numRows === 0 || next.numCols === 0) {
    return next;
  }

  const expanded = expandRectToMergedBounds(next, rect);
  const { startRow, endRow, startCol, endCol } = expanded;
  const rowspan = endRow - startRow + 1;
  const colspan = endCol - startCol + 1;

  if (rowspan <= 1 && colspan <= 1) {
    return next;
  }

  const topLeftSlot = next.slots[startRow][startCol];
  if (
    topLeftSlot.anchorRow === startRow &&
    topLeftSlot.anchorCol === startCol &&
    topLeftSlot.cell.rowspan === rowspan &&
    topLeftSlot.cell.colspan === colspan
  ) {
    return next;
  }

  const seenAnchors = new Set<string>();
  const rowContentGroups: string[] = [];
  let chosenAlign: CellAlign = topLeftSlot.cell.align;

  for (let r = startRow; r <= endRow; r++) {
    const rowParts: string[] = [];
    for (let c = startCol; c <= endCol; c++) {
      const slot = next.slots[r][c];
      const key = `${slot.anchorRow},${slot.anchorCol}`;
      if (seenAnchors.has(key)) continue;
      seenAnchors.add(key);

      if (!chosenAlign && slot.cell.align) {
        chosenAlign = slot.cell.align;
      }

      const trimmed = slot.cell.content.trim();
      if (trimmed.length > 0) {
        rowParts.push(trimmed);
      }
    }
    if (rowParts.length > 0) {
      rowContentGroups.push(rowParts.join(' '));
    }
  }

  const mergedContent = rowContentGroups.join('<br>');
  const mergedCell: TableCellModel = {
    content: mergedContent,
    isHeader: topLeftSlot.cell.isHeader,
    colspan,
    rowspan,
    align: chosenAlign
  };

  for (let r = startRow; r <= endRow; r++) {
    for (let c = startCol; c <= endCol; c++) {
      next.slots[r][c] = {
        anchorRow: startRow,
        anchorCol: startCol,
        cell: mergedCell
      };
    }
  }

  return next;
}

/**
 * Unmerges a merged cell covering `(row, col)` back into individual 1x1 cells.
 */
export function unmergeCellInGrid(grid: TableGridModel, row: number, col: number): TableGridModel {
  const next = cloneTableGrid(grid);
  const targetSlot = next.slots[row]?.[col];
  if (!targetSlot) {
    return next;
  }

  const { anchorRow, anchorCol, cell } = targetSlot;
  if (cell.colspan <= 1 && cell.rowspan <= 1) {
    return next;
  }

  const endRow = Math.min(next.numRows - 1, anchorRow + cell.rowspan - 1);
  const endCol = Math.min(next.numCols - 1, anchorCol + cell.colspan - 1);

  for (let r = anchorRow; r <= endRow; r++) {
    const rowHasHeaderOutside = next.slots[r].some(
      (s, cIdx) => (cIdx < anchorCol || cIdx > endCol) && s.cell.isHeader
    );
    const isRowHeader = r === anchorRow ? cell.isHeader : rowHasHeaderOutside;

    for (let c = anchorCol; c <= endCol; c++) {
      const splitCell: TableCellModel = {
        content: r === anchorRow && c === anchorCol ? cell.content : '',
        isHeader: isRowHeader,
        colspan: 1,
        rowspan: 1,
        align: cell.align
      };
      next.slots[r][c] = {
        anchorRow: r,
        anchorCol: c,
        cell: splitCell
      };
    }
  }

  return next;
}

/**
 * Updates the content of the anchor cell covering `(row, col)`.
 */
export function updateCellContentInGrid(
  grid: TableGridModel,
  row: number,
  col: number,
  newContent: string
): TableGridModel {
  const next = cloneTableGrid(grid);
  const slot = next.slots[row]?.[col];
  if (!slot) return next;
  slot.cell.content = newContent.trim();
  return next;
}

/**
 * Returns true if any cell in the grid has colspan > 1 or rowspan > 1.
 */
export function hasMergedCells(grid: TableGridModel): boolean {
  for (let r = 0; r < grid.numRows; r++) {
    for (let c = 0; c < grid.numCols; c++) {
      const slot = grid.slots[r][c];
      if (slot.anchorRow === r && slot.anchorCol === c) {
        if (slot.cell.colspan > 1 || slot.cell.rowspan > 1) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Serializes a TableGridModel to clean, 2-space-indented HTML <table> markup.
 */
export function serializeHtmlTable(grid: TableGridModel): string {
  const lines: string[] = ['<table>'];

  for (let r = 0; r < grid.numRows; r++) {
    lines.push('  <tr>');
    for (let c = 0; c < grid.numCols; c++) {
      const slot = grid.slots[r][c];
      if (slot.anchorRow !== r || slot.anchorCol !== c) {
        continue;
      }

      const { cell } = slot;
      const tag = cell.isHeader ? 'th' : 'td';
      const attrs: string[] = [];
      if (cell.colspan > 1) {
        attrs.push(`colspan="${cell.colspan}"`);
      }
      if (cell.rowspan > 1) {
        attrs.push(`rowspan="${cell.rowspan}"`);
      }
      if (cell.align) {
        attrs.push(`style="text-align: ${cell.align};"`);
      }

      const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
      const rawFormatted = formatCellContentForHtml(cell.content);
      const singleLineContent = grid.linePrefix
        ? rawFormatted.replace(/\r?\n/g, '<br>')
        : rawFormatted;

      lines.push(`    <${tag}${attrStr}>${singleLineContent}</${tag}>`);
    }
    lines.push('  </tr>');
  }

  lines.push('</table>');

  if (grid.linePrefix) {
    return lines.map(l => `${grid.linePrefix}${l}`).join('\n');
  }
  return lines.join('\n');
}

/**
 * Serializes a 1x1 TableGridModel back into a standard Markdown table.
 */
export function serializeMarkdownTable(grid: TableGridModel): string {
  if (grid.numRows === 0 || grid.numCols === 0) {
    return '';
  }

  const escapeForMdCell = (raw: string): string => {
    const normalized = raw.replace(/\r?\n/g, '<br>').trim();
    let out = '';
    let inCode = false;
    let codeTicks = 0;
    let inMath: 'none' | 'inline' | 'display' = 'none';
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      if (ch === '\\' && i + 1 < normalized.length) {
        out += ch + normalized[i + 1];
        i++;
        continue;
      }
      if (ch === '`' && inMath === 'none') {
        let ticks = 1;
        while (i + ticks < normalized.length && normalized[i + ticks] === '`') {
          ticks++;
        }
        out += normalized.slice(i, i + ticks);
        i += ticks - 1;
        if (!inCode) {
          inCode = true;
          codeTicks = ticks;
        } else if (ticks === codeTicks) {
          inCode = false;
          codeTicks = 0;
        }
        continue;
      }
      if (ch === '$' && !inCode) {
        if (normalized[i + 1] === '$') {
          if (inMath === 'none') inMath = 'display';
          else if (inMath === 'display') inMath = 'none';
          out += '$$';
          i++;
          continue;
        }
        if (inMath === 'none') inMath = 'inline';
        else if (inMath === 'inline') inMath = 'none';
        out += ch;
        continue;
      }
      if (ch === '|' && !inCode) {
        out += '\\|';
        continue;
      }
      out += ch;
    }
    return out;
  };

  const mdLines: string[] = [];

  // Header row (row 0)
  const headerCells: string[] = [];
  const delimCells: string[] = [];
  for (let c = 0; c < grid.numCols; c++) {
    const slot = grid.slots[0][c];
    const text = slot.anchorRow === 0 && slot.anchorCol === c ? slot.cell.content : '';
    headerCells.push(escapeForMdCell(text));

    const align = slot.cell.align;
    if (align === 'center') {
      delimCells.push(':---:');
    } else if (align === 'left') {
      delimCells.push(':---');
    } else if (align === 'right') {
      delimCells.push('---:');
    } else {
      delimCells.push('---');
    }
  }

  mdLines.push(`| ${headerCells.join(' | ')} |`);
  mdLines.push(`| ${delimCells.join(' | ')} |`);

  for (let r = 1; r < grid.numRows; r++) {
    const rowCells: string[] = [];
    for (let c = 0; c < grid.numCols; c++) {
      const slot = grid.slots[r][c];
      const text = slot.anchorRow === r && slot.anchorCol === c ? slot.cell.content : '';
      rowCells.push(escapeForMdCell(text));
    }
    mdLines.push(`| ${rowCells.join(' | ')} |`);
  }

  if (grid.linePrefix) {
    return mdLines.map(l => `${grid.linePrefix}${l}`).join('\n');
  }
  return mdLines.join('\n');
}

interface LineSpan {
  from: number;
  to: number;
  text: string;
}

function splitLinesWithOffsets(docText: string): {
  lines: LineSpan[];
  fencedLines: Set<number>;
} {
  const lines: LineSpan[] = [];
  const fencedLines = new Set<number>();
  let offset = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const rawParts = docText.split('\n');
  for (let i = 0; i < rawParts.length; i++) {
    const rawPart = rawParts[i];
    const hasCr = rawPart.endsWith('\r');
    const text = hasCr ? rawPart.slice(0, -1) : rawPart;
    const from = offset;
    const to = offset + text.length;
    lines.push({ from, to, text });
    offset += rawPart.length + 1;

    const stripped = text.replace(BLOCKQUOTE_PREFIX_RE, '').trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(stripped);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        fencedLines.add(i);
        continue;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        fencedLines.add(i);
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        continue;
      }
    }

    if (inFence) {
      fencedLines.add(i);
    }
  }

  return { lines, fencedLines };
}

/**
 * Finds all top-level Markdown tables in `docText` (outside fenced code blocks).
 */
export function findAllMarkdownTables(docText: string): LocatedTableBlock[] {
  const { lines, fencedLines } = splitLinesWithOffsets(docText);
  const results: LocatedTableBlock[] = [];

  let i = 0;
  while (i < lines.length - 1) {
    if (fencedLines.has(i) || fencedLines.has(i + 1)) {
      i++;
      continue;
    }

    const prefix0 = BLOCKQUOTE_PREFIX_RE.exec(lines[i].text)?.[1] ?? '';
    const prefix1 = BLOCKQUOTE_PREFIX_RE.exec(lines[i + 1].text)?.[1] ?? '';
    const depth0 = (prefix0.match(/>/g) || []).length;
    const depth1 = (prefix1.match(/>/g) || []).length;

    const stripped0 = lines[i].text.replace(BLOCKQUOTE_PREFIX_RE, '');
    const stripped1 = lines[i + 1].text.replace(BLOCKQUOTE_PREFIX_RE, '');

    if (
      depth0 === depth1 &&
      isPotentialMarkdownTableRow(stripped0) &&
      isMarkdownDelimiterRow(stripped1)
    ) {
      const startLine = i;
      let endLine = i + 1;
      while (endLine + 1 < lines.length && !fencedLines.has(endLine + 1)) {
        const nextText = lines[endLine + 1].text;
        const nextPrefix = BLOCKQUOTE_PREFIX_RE.exec(nextText)?.[1] ?? '';
        const nextDepth = (nextPrefix.match(/>/g) || []).length;
        const nextStripped = nextText.replace(BLOCKQUOTE_PREFIX_RE, '');
        if (nextDepth === depth0 && isPotentialMarkdownTableRow(nextStripped)) {
          endLine++;
        } else {
          break;
        }
      }

      const rawTableLines = lines.slice(startLine, endLine + 1).map(l => l.text);
      const grid = parseMarkdownTableLines(rawTableLines);
      if (grid) {
        results.push({
          kind: 'markdown',
          startLine,
          endLine,
          fromOffset: lines[startLine].from,
          toOffset: lines[endLine].to,
          linePrefix: grid.linePrefix,
          grid
        });
      }

      i = endLine + 1;
      continue;
    }

    i++;
  }

  return results;
}

/**
 * Finds all HTML <table>...</table> blocks in `docText` (outside fenced code blocks).
 */
export function findAllHtmlTables(docText: string): LocatedTableBlock[] {
  const { lines, fencedLines } = splitLinesWithOffsets(docText);
  const results: LocatedTableBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    if (fencedLines.has(i)) {
      i++;
      continue;
    }

    const stripped = lines[i].text.replace(BLOCKQUOTE_PREFIX_RE, '').trim();
    if (/^<table\b/i.test(stripped)) {
      const startLine = i;
      let depth = 0;
      let endLine = -1;

      for (let j = startLine; j < lines.length; j++) {
        if (fencedLines.has(j)) break;
        const rowStripped = lines[j].text.replace(BLOCKQUOTE_PREFIX_RE, '');
        const opens = (rowStripped.match(/<table\b/gi) || []).length;
        const closes = (rowStripped.match(/<\/table\s*>/gi) || []).length;
        depth += opens - closes;
        if (closes > 0 && depth <= 0) {
          endLine = j;
          break;
        }
      }

      if (endLine !== -1) {
        const rawBlock = lines
          .slice(startLine, endLine + 1)
          .map(l => l.text)
          .join('\n');
        const grid = parseHtmlTable(rawBlock);
        if (grid) {
          results.push({
            kind: 'html',
            startLine,
            endLine,
            fromOffset: lines[startLine].from,
            toOffset: lines[endLine].to,
            linePrefix: grid.linePrefix,
            grid
          });
        }
        i = endLine + 1;
        continue;
      }
    }

    i++;
  }

  return results;
}

/**
 * Finds the Markdown or HTML table block containing `targetLineZeroBased`
 * (or immediately ending on `targetLineZeroBased - 1` when CM6 widget pos points past end).
 */
export function findTableAtLine(
  docText: string,
  targetLineZeroBased: number,
  preferredKind?: 'markdown' | 'html'
): LocatedTableBlock | null {
  const mdTables = preferredKind === 'html' ? [] : findAllMarkdownTables(docText);
  const htmlTables = preferredKind === 'markdown' ? [] : findAllHtmlTables(docText);
  const all = [...mdTables, ...htmlTables];

  const exact = all.find(
    t => targetLineZeroBased >= t.startLine && targetLineZeroBased <= t.endLine
  );
  if (exact) return exact;

  const adjacent = all.find(
    t => targetLineZeroBased - 1 === t.endLine || targetLineZeroBased + 1 === t.startLine
  );
  return adjacent ?? null;
}

/**
 * Computes which cell rectangle `[startRow..endRow, startCol..endCol]` is covered by
 * a character selection `[selFrom, selTo]` inside a raw Markdown table in Source Mode.
 */
export function resolveMarkdownTableSelectionFromOffsets(
  docText: string,
  table: LocatedTableBlock,
  selFrom: number,
  selTo: number
): CellRect | null {
  if (table.kind !== 'markdown') return null;
  const from = Math.max(table.fromOffset, Math.min(selFrom, selTo));
  const to = Math.min(table.toOffset, Math.max(selFrom, selTo));
  if (to <= from) return null;

  const { lines } = splitLinesWithOffsets(docText);
  let minRow = Number.POSITIVE_INFINITY;
  let maxRow = Number.NEGATIVE_INFINITY;
  let minCol = Number.POSITIVE_INFINITY;
  let maxCol = Number.NEGATIVE_INFINITY;

  for (let lineIdx = table.startLine; lineIdx <= table.endLine; lineIdx++) {
    // Skip delimiter line (startLine + 1)
    if (lineIdx === table.startLine + 1) continue;

    const line = lines[lineIdx];
    if (!line || to < line.from || from > line.to) continue;

    const gridRow = lineIdx === table.startLine ? 0 : lineIdx - table.startLine - 1;
    const localStart = Math.max(0, from - line.from);
    const localEnd = Math.min(line.text.length, to - line.from);
    if (localEnd < localStart) continue;

    // Find unescaped pipe positions along this line to map character offsets to columns
    const pipePositions = findUnescapedCellPipePositions(line.text);
    const touchedCols = mapLineSliceToColumns(
      line.text,
      pipePositions,
      localStart,
      localEnd,
      table.grid.numCols
    );

    if (touchedCols) {
      minRow = Math.min(minRow, gridRow);
      maxRow = Math.max(maxRow, gridRow);
      minCol = Math.min(minCol, touchedCols.startCol);
      maxCol = Math.max(maxCol, touchedCols.endCol);
    }
  }

  if (!Number.isFinite(minRow) || !Number.isFinite(minCol)) {
    return null;
  }

  const rect: CellRect = {
    startRow: minRow,
    endRow: maxRow,
    startCol: minCol,
    endCol: maxCol
  };

  if (countDistinctCellsInRect(table.grid, rect) < 2) {
    return null;
  }
  return rect;
}

function findUnescapedCellPipePositions(lineText: string): number[] {
  const positions: number[] = [];
  let inCode = false;
  let codeTicks = 0;
  let inMath: 'none' | 'inline' | 'display' = 'none';
  let wikiDepth = 0;

  const prefixLen = BLOCKQUOTE_PREFIX_RE.exec(lineText)?.[1]?.length ?? 0;

  for (let i = prefixLen; i < lineText.length; i++) {
    const ch = lineText[i];
    if (ch === '\\' && i + 1 < lineText.length) {
      i++;
      continue;
    }
    if (ch === '`' && inMath === 'none') {
      let ticks = 1;
      while (i + ticks < lineText.length && lineText[i + ticks] === '`') {
        ticks++;
      }
      i += ticks - 1;
      if (!inCode) {
        inCode = true;
        codeTicks = ticks;
      } else if (ticks === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      continue;
    }
    if (!inCode) {
      if (ch === '$') {
        const isDouble = i + 1 < lineText.length && lineText[i + 1] === '$';
        if (isDouble) {
          i++;
          inMath = inMath === 'none' ? 'display' : inMath === 'display' ? 'none' : inMath;
          continue;
        }
        inMath = inMath === 'none' ? 'inline' : inMath === 'inline' ? 'none' : inMath;
        continue;
      }
      if (inMath === 'none') {
        if (ch === '[' && i + 1 < lineText.length && lineText[i + 1] === '[') {
          wikiDepth++;
          i++;
          continue;
        }
        if (ch === ']' && i + 1 < lineText.length && lineText[i + 1] === ']' && wikiDepth > 0) {
          wikiDepth--;
          i++;
          continue;
        }
        if (ch === '|' && wikiDepth === 0) {
          positions.push(i);
        }
      }
    }
  }

  return positions;
}

function mapLineSliceToColumns(
  lineText: string,
  pipePositions: number[],
  localStart: number,
  localEnd: number,
  numCols: number
): { startCol: number; endCol: number } | null {
  if (numCols <= 0) return null;

  const strippedPrefixLen = BLOCKQUOTE_PREFIX_RE.exec(lineText)?.[1]?.length ?? 0;
  const trimmedAfterPrefix = lineText.slice(strippedPrefixLen).trimStart();
  const hasLeadingPipe = trimmedAfterPrefix.startsWith('|');
  const hasTrailingPipe = lineText.trimEnd().endsWith('|') && pipePositions.length >= 2;

  const cellRanges: { start: number; end: number }[] = [];
  if (pipePositions.length === 0) {
    cellRanges.push({ start: strippedPrefixLen, end: lineText.length });
  } else {
    if (!hasLeadingPipe) {
      cellRanges.push({ start: strippedPrefixLen, end: pipePositions[0] });
    }
    for (let i = 0; i < pipePositions.length - 1; i++) {
      cellRanges.push({ start: pipePositions[i] + 1, end: pipePositions[i + 1] });
    }
    if (!hasTrailingPipe) {
      cellRanges.push({
        start: pipePositions[pipePositions.length - 1] + 1,
        end: lineText.length
      });
    }
  }

  let startCol = Number.POSITIVE_INFINITY;
  let endCol = Number.NEGATIVE_INFINITY;
  for (let c = 0; c < Math.min(numCols, cellRanges.length); c++) {
    const r = cellRanges[c];
    if (localEnd >= r.start && localStart <= r.end) {
      startCol = Math.min(startCol, c);
      endCol = Math.max(endCol, c);
    }
  }

  if (!Number.isFinite(startCol)) {
    return null;
  }
  return { startCol, endCol };
}
