import {
  countDistinctCellsInRect,
  expandRectToMergedBounds,
  findAllHtmlTables,
  findAllMarkdownTables,
  findTableAtLine,
  hasMergedCells,
  mergeCellsInGrid,
  parseHtmlTable,
  parseMarkdownTableLines,
  resolveMarkdownTableSelectionFromOffsets,
  serializeHtmlTable,
  serializeMarkdownTable,
  splitMarkdownTableRow,
  unmergeCellInGrid
} from '../src/features/table-merge/table-model';
import {
  computeDomTableLayout,
  expandDomRect
} from '../src/features/table-merge/table-selection-menu';

describe('Table Cell Merge Engine & HTML Table Model', () => {
  describe('Markdown table parsing and HTML conversion', () => {
    test('merges header cells into clean colspan HTML matching user specification', () => {
      const mdLines = [
        '| Personal Information | |',
        '| --- | --- |',
        '| Name | Age |',
        '| John | 30 |'
      ];

      const grid = parseMarkdownTableLines(mdLines);
      expect(grid).not.toBeNull();
      expect(grid?.numRows).toBe(3);
      expect(grid?.numCols).toBe(2);

      const merged = mergeCellsInGrid(grid!, {
        startRow: 0,
        endRow: 0,
        startCol: 0,
        endCol: 1
      });

      const html = serializeHtmlTable(merged);
      expect(html).toBe(
        [
          '<table>',
          '  <tr>',
          '    <th colspan="2">Personal Information</th>',
          '  </tr>',
          '  <tr>',
          '    <td>Name</td>',
          '    <td>Age</td>',
          '  </tr>',
          '  <tr>',
          '    <td>John</td>',
          '    <td>30</td>',
          '  </tr>',
          '</table>'
        ].join('\n')
      );
    });

    test('merges vertical cells using rowspan and joins non-empty rows with <br>', () => {
      const mdLines = [
        '| Category | Value |',
        '| --- | --- |',
        '| Group A | 10 |',
        '| | 20 |',
        '| Part 1 | 30 |',
        '| Part 2 | 40 |'
      ];

      const grid = parseMarkdownTableLines(mdLines)!;
      // Merge (1,0) and (2,0) where (2,0) is empty -> no trailing <br>
      const merged1 = mergeCellsInGrid(grid, {
        startRow: 1,
        endRow: 2,
        startCol: 0,
        endCol: 0
      });
      // Merge (3,0) and (4,0) where both have content -> joined with <br>
      const merged2 = mergeCellsInGrid(merged1, {
        startRow: 3,
        endRow: 4,
        startCol: 0,
        endCol: 0
      });

      const html = serializeHtmlTable(merged2);
      expect(html).toContain('<td rowspan="2">Group A</td>');
      expect(html).toContain('<td rowspan="2">Part 1<br>Part 2</td>');
    });

    test('supports 2D rectangular block merge (both colspan and rowspan) and column alignments', () => {
      const mdLines = [
        '| Col 1 | Col 2 | Col 3 |',
        '| :--- | :---: | ---: |',
        '| A | B | 100 |',
        '| C | D | 200 |'
      ];

      const grid = parseMarkdownTableLines(mdLines)!;
      const merged = mergeCellsInGrid(grid, {
        startRow: 1,
        endRow: 2,
        startCol: 0,
        endCol: 1
      });

      const html = serializeHtmlTable(merged);
      expect(html).toContain(
        '<td colspan="2" rowspan="2" style="text-align: left;">A B<br>C D</td>'
      );
      expect(html).toContain('<td style="text-align: right;">100</td>');
      expect(html).toContain('<td style="text-align: right;">200</td>');
    });

    test('handles escaped pipes, inline code pipes, math pipes, and wikilink aliases', () => {
      const cells = splitMarkdownTableRow(
        '| `a | b` | $P(A | B) + \\|x\\|$ | [[Note|Alias]] | literal \\| pipe |'
      );
      expect(cells).toEqual([
        '`a | b`',
        '$P(A | B) + \\|x\\|$',
        '[[Note|Alias]]',
        'literal | pipe'
      ]);
    });

    test('preserves LaTeX < and > inequalities and cleans <br> inside display math across HTML round-trips', () => {
      const mdLines = [
        '| Condition | Potential |',
        '| --- | --- |',
        '| $0 < r < R$ | $$<br>\\begin{align}<br>u_{ij} &= 1<br>\\end{align}<br>$$ |',
        '| $i > j$ | Normal |'
      ];

      const grid = parseMarkdownTableLines(mdLines)!;
      const merged = mergeCellsInGrid(grid, {
        startRow: 0,
        endRow: 0,
        startCol: 0,
        endCol: 1
      });
      const html1 = serializeHtmlTable(merged);

      // Inside HTML markup, < and > inside math are safely escaped so HTML5 parser does not treat <r as tag
      expect(html1).toContain('$0 &lt; r &lt; R$');
      expect(html1).not.toContain('$$<br>');

      // Re-parsing HTML table restores clean LaTeX in model and does not double-escape on subsequent merge
      const reparsed = parseHtmlTable(html1)!;
      expect(reparsed).not.toBeNull();
      expect(reparsed.slots[1][0].cell.content).toBe('$0 < r < R$');
      expect(reparsed.slots[1][1].cell.content).toContain('\\begin{align}');

      const mergedAgain = mergeCellsInGrid(reparsed, {
        startRow: 1,
        endRow: 2,
        startCol: 0,
        endCol: 0
      });
      const html2 = serializeHtmlTable(mergedAgain);
      expect(html2).toContain('$0 &lt; r &lt; R$<br>$i &gt; j$');
      expect(html2).not.toContain('&amp;lt;');
    });

    test('preserves callout / blockquote prefixes when converting tables inside callouts', () => {
      const doc = [
        '> [!info] Summary',
        '> | Header A | |',
        '> | --- | --- |',
        '> | Val 1 | Val 2 |'
      ].join('\n');

      const tables = findAllMarkdownTables(doc);
      expect(tables.length).toBe(1);
      expect(tables[0].linePrefix).toBe('> ');

      const merged = mergeCellsInGrid(tables[0].grid, {
        startRow: 0,
        endRow: 0,
        startCol: 0,
        endCol: 1
      });
      const html = serializeHtmlTable(merged);
      const htmlLines = html.split('\n');
      expect(htmlLines.every(line => line.startsWith('> '))).toBe(true);
      expect(html).toContain('>     <th colspan="2">Header A</th>');
    });

    test('ignores tables inside fenced code blocks and Setext H2 headings', () => {
      const doc = [
        'Section Title',
        '---',
        '',
        '```markdown',
        '| Fake | Table |',
        '| --- | --- |',
        '| 1 | 2 |',
        '```',
        '',
        '```html',
        '<table><tr><td>Fake HTML</td></tr></table>',
        '```',
        '',
        '| Real | Table |',
        '| --- | --- |',
        '| X | Y |'
      ].join('\n');

      const mdTables = findAllMarkdownTables(doc);
      const htmlTables = findAllHtmlTables(doc);
      expect(mdTables.length).toBe(1);
      expect(mdTables[0].grid.slots[1][0].cell.content).toBe('X');
      expect(htmlTables.length).toBe(0);
    });
  });

  describe('Iterative HTML table merging, expansion, unmerging, and Markdown round-trip', () => {
    test('expands selection automatically when partially overlapping an existing merged cell', () => {
      const html = [
        '<table>',
        '  <tr>',
        '    <th colspan="2">Merged Header</th>',
        '    <th>Col 3</th>',
        '  </tr>',
        '  <tr>',
        '    <td>A</td>',
        '    <td>B</td>',
        '    <td>C</td>',
        '  </tr>',
        '</table>'
      ].join('\n');

      const grid = parseHtmlTable(html)!;
      expect(grid.numRows).toBe(2);
      expect(grid.numCols).toBe(3);

      // Selecting (0, 1) to (1, 1) partially overlaps (0, 0..1), so it must expand to (0..1, 0..1)
      const expanded = expandRectToMergedBounds(grid, {
        startRow: 0,
        endRow: 1,
        startCol: 1,
        endCol: 1
      });
      expect(expanded).toEqual({
        startRow: 0,
        endRow: 1,
        startCol: 0,
        endCol: 1
      });
      expect(countDistinctCellsInRect(grid, expanded)).toBe(3);
    });

    test('unmerges cells and converts back to Markdown table when no merged cells remain', () => {
      const html = [
        '<table>',
        '  <tr>',
        '    <th colspan="2">Title</th>',
        '  </tr>',
        '  <tr>',
        '    <td>John</td>',
        '    <td>30</td>',
        '  </tr>',
        '</table>'
      ].join('\n');

      const grid = parseHtmlTable(html)!;
      expect(hasMergedCells(grid)).toBe(true);

      const unmerged = unmergeCellInGrid(grid, 0, 1);
      expect(hasMergedCells(unmerged)).toBe(false);
      expect(unmerged.slots[0][0].cell.content).toBe('Title');
      expect(unmerged.slots[0][1].cell.content).toBe('');

      const md = serializeMarkdownTable(unmerged);
      expect(md).toBe(['| Title |  |', '| --- | --- |', '| John | 30 |'].join('\n'));
    });
  });

  describe('Source Mode offset selection & DOM table layout resolver', () => {
    test('resolves multi-cell selection from character offsets in Source Mode', () => {
      const doc = [
        '# Heading',
        '',
        '| Alpha | Beta | Gamma |',
        '| --- | --- | --- |',
        '| 1 | 2 | 3 |'
      ].join('\n');

      const located = findTableAtLine(doc, 2, 'markdown')!;
      expect(located).not.toBeNull();

      const selStart = doc.indexOf('Alpha');
      const selEnd = doc.indexOf('Beta') + 2;
      const rect = resolveMarkdownTableSelectionFromOffsets(doc, located, selStart, selEnd);
      expect(rect).toEqual({
        startRow: 0,
        endRow: 0,
        startCol: 0,
        endCol: 1
      });
    });

    test('computes accurate 2D DOM table coordinates in presence of colspan and rowspan', () => {
      const parsed = new DOMParser().parseFromString(
        `<table>
          <tr><th id="c00" colspan="2">H</th><th id="c02">H3</th></tr>
          <tr><td id="c10" rowspan="2">Left</td><td id="c11">MidTop</td><td id="c12">RightTop</td></tr>
          <tr><td id="c21">MidBot</td><td id="c22">RightBot</td></tr>
        </table>`,
        'text/html'
      );
      const tableEl = parsed.querySelector('table')!;
      const layout = computeDomTableLayout(tableEl);

      expect(layout.numRows).toBe(3);
      expect(layout.numCols).toBe(3);

      const c21 = parsed.getElementById('c21') as HTMLTableCellElement;
      const c22 = parsed.getElementById('c22') as HTMLTableCellElement;
      expect(layout.cellToCoords.get(c21)).toEqual({
        row: 2,
        col: 1,
        rowspan: 1,
        colspan: 1
      });
      expect(layout.cellToCoords.get(c22)).toEqual({
        row: 2,
        col: 2,
        rowspan: 1,
        colspan: 1
      });

      const expanded = expandDomRect(layout, {
        startRow: 2,
        endRow: 2,
        startCol: 0,
        endCol: 1
      });
      expect(expanded).toEqual({
        startRow: 1,
        endRow: 2,
        startCol: 0,
        endCol: 1
      });
    });

    test('H8: parseHtmlTable handles <br> across multiple display math cells and currency $5 safely', () => {
      const html = [
        '<table>',
        '  <tr><td>$$a + b <br> c = d$$</td><td>$$<br>x = 1$$</td></tr>',
        '  <tr><td>Cost is $5 and $x < y$</td><td>OK</td></tr>',
        '</table>'
      ].join('\n');

      const grid = parseHtmlTable(html)!;
      expect(grid).not.toBeNull();
      expect(grid.slots[0][1].cell.content).not.toContain('&lt;br&gt;');
      expect(grid.slots[1][0].cell.content).toContain('Cost is $5');
      expect(grid.slots[1][0].cell.content).toContain('x');
      expect(grid.slots[1][0].cell.content).toContain('y');
    });
  });
});
