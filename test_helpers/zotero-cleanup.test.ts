import { deduplicateZoteroNoteContent } from '../src/features/zotero-cleanup';

describe('Zotero cleanup bounded annotation removal', () => {
  it('removes duplicate annotation blocks without deleting prose or display equations below them', () => {
    const input = [
      '# Reading Notes',
      '',
      '<mark class="hltr-yellow">Duplicate quote</mark> ([p. 1](zotero://open-pdf/library/items/ABC?page=1))',
      '',
      'Some user notes right after a blank line should stay.',
      '',
      '$$',
      'E = mc^2',
      '$$ ^eq-energy',
      '',
      '<mark class="hltr-green">Unique quote</mark> ([p. 2](zotero://open-pdf/library/items/DEF?page=2))'
    ].join('\n');

    const existing = new Set(['zotero://open-pdf/library/items/ABC?page=1']);
    const result = deduplicateZoteroNoteContent(input, existing);

    expect(result.removedCount).toBe(1);
    expect(result.cleaned).not.toContain('Duplicate quote');
    expect(result.cleaned).toContain('Some user notes right after a blank line should stay.');
    expect(result.cleaned).toContain('E = mc^2');
    expect(result.cleaned).toContain('Unique quote');
  });

  it('stops blockquote annotation deletion before a display math fence with no blank line', () => {
    const input = [
      '> <mark class="hltr-yellow">Dup</mark> (zotero://open-pdf/library/items/DUP?page=3)',
      '> $$',
      '> x = y',
      '> $$'
    ].join('\n');

    const existing = new Set(['zotero://open-pdf/library/items/DUP?page=3']);
    const result = deduplicateZoteroNoteContent(input, existing);

    expect(result.removedCount).toBe(1);
    expect(result.cleaned).not.toContain('Dup');
    expect(result.cleaned).toContain('x = y');
  });

  it('does NOT delete ?page=1 when ?page=12 exists (exact URL matching)', () => {
    const input = [
      '<mark class="hltr-yellow">Page 1 unique</mark> ([p. 1](zotero://open-pdf/library/items/ABCD?page=1))'
    ].join('\n');

    const existing = new Set(['zotero://open-pdf/library/items/ABCD?page=12']);
    const result = deduplicateZoteroNoteContent(input, existing);

    expect(result.removedCount).toBe(0);
    expect(result.cleaned).toContain('Page 1 unique');
  });

  it('preserves user commentary and bullets inside the same blockquote below a closed annotation', () => {
    const input = [
      '> <mark class="hltr-yellow">Quote</mark> ([Smith 2023, p. 5](zotero://open-pdf/library/items/XYZ?page=5))',
      '> My own thesis insight on Smith claim',
      '> - Supporting point A'
    ].join('\n');

    const existing = new Set(['zotero://open-pdf/library/items/XYZ?page=5']);
    const result = deduplicateZoteroNoteContent(input, existing);

    expect(result.removedCount).toBe(1);
    expect(result.cleaned).not.toContain('Quote');
    expect(result.cleaned).toContain('My own thesis insight on Smith claim');
    expect(result.cleaned).toContain('Supporting point A');
  });
});
