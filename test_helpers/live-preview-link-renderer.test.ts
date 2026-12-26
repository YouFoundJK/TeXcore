import { ChangeSet, RangeSet, RangeSetBuilder, RangeValue } from '@codemirror/state';
import * as obsidian from 'obsidian';
import { TFile } from 'obsidian';
import { renderMathLinkContent } from '../src/core/linker/helper';
import { LatexLinkProvider } from '../src/core/linker/latex-provider';
import { MockAppBuilder } from './AppBuilder';
import { FileBuilder } from './FileBuilder';
import LatexReferencer from '../src/main';
import type { PluginSettings } from '../src/settings/settings';

class MockPointDecoration extends RangeValue {
  point = true;
  startSide = 499999999; // CM6 default inclusive: false replace startSide
  endSide = -499999999;

  constructor(public readonly label: string) {
    super();
  }

  eq(other: RangeValue): boolean {
    return other instanceof MockPointDecoration && this.label === other.label;
  }
}

describe('Live Preview equation link renderer regression tests', () => {
  it('replaces full wikilink span [p, p+17] so CM6 RangeSet.spans never splits inside MathWidget', () => {
    const buildObsidianSet = (p: number) => {
      const b = new RangeSetBuilder<MockPointDecoration>();
      b.add(p, p + 3, new MockPointDecoration('null-open')); // [[#
      b.add(p + 15, p + 17, new MockPointDecoration('null-close')); // ]]
      return b.finish();
    };

    const buildMathWidgetSet = (p: number, label: string) => {
      const b = new RangeSetBuilder<MockPointDecoration>();
      b.add(p, p + 17, new MockPointDecoration(label)); // full [[#^eq-...]]
      return b.finish();
    };

    // Rank 0 = Prec.highest (our plugin), Rank 1 = Obsidian's Live Preview
    const setsOld = [buildMathWidgetSet(10, '(4)'), buildObsidianSet(10)];
    const spansOld: Array<{ from: number; to: number; label: string; openCount: number }> = [];
    RangeSet.spans(setsOld, 0, 40, {
      point(from, to, value, _active, openCount) {
        spansOld.push({ from, to, label: value.label, openCount });
      },
      span() {}
    });

    expect(spansOld).toEqual([{ from: 10, to: 27, label: '(4)', openCount: 0 }]);

    // Simulate an edit above the line (offset shifts 10 -> 15) AND/OR renumbering (4) -> (5)
    const setsNew = [buildMathWidgetSet(15, '(5)'), buildObsidianSet(15)];
    const textDiff = ChangeSet.of([{ from: 0, to: 0, insert: '12345' }], 40);
    const changed: Array<{ from: number; to: number }> = [];
    RangeSet.compare(setsOld, setsNew, textDiff, {
      compareRange() {},
      comparePoint(from: number, to: number) {
        changed.push({ from, to });
      }
    });

    // Changed range must start at fullFrom (15), never mid-widget (18)
    expect(changed.length).toBeGreaterThan(0);
    expect(changed[0].from).toBe(15);

    const emitted: Array<{ from: number; to: number; label: string; openCount: number }> = [];
    RangeSet.spans(setsNew, changed[0].from, changed[0].to, {
      point(from, to, value, _active, openCount) {
        emitted.push({ from, to, label: value.label, openCount });
      },
      span() {}
    });

    // openCount must be 0 (not > active.length), so CM6 calls MathWidget.toDOM() instead of continueWidget()
    expect(emitted).toEqual([{ from: 15, to: 32, label: '(5)', openCount: 0 }]);
  });

  it('renderMathLinkContent handles plain text without calling renderMath and returns false', () => {
    const spy = jest.spyOn(obsidian, 'renderMath');
    const container = document.createElement('span');

    const hasMath = renderMathLinkContent('(5)', container);

    expect(hasMath).toBe(false);
    expect(container.textContent).toBe('(5)');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('renderMathLinkContent renders inline $...$ math and returns true', () => {
    const spy = jest.spyOn(obsidian, 'renderMath');
    const container = document.createElement('span');

    const hasMath = renderMathLinkContent('Eq. $(5)$', container);

    expect(hasMath).toBe(true);
    expect(container.textContent).toBe('Eq. (5)');
    expect(spy).toHaveBeenCalledWith('(5)', false);
    spy.mockRestore();
  });

  it('LatexLinkProvider resolves equation using explicit sourceContext even when activeView is null', () => {
    const content = [
      '$$',
      'E = mc^2',
      '% id: eq-mhvg3tea',
      '$$',
      '',
      'See [[#^eq-mhvg3tea]].'
    ].join('\n');

    const mockApp = MockAppBuilder.make().file('note.md', new FileBuilder().text(content)).done();

    const targetFile = mockApp.vault.getFileByPath('note.md');
    expect(targetFile).toBeInstanceOf(TFile);
    if (!targetFile) return;

    const mockPlugin = {
      app: mockApp,
      settings: {
        numberOnlyReferencedEquations: true,
        eqNumberPrefix: '',
        eqNumberSuffix: '',
        eqNumberInit: 1,
        eqNumberStyle: 'arabic',
        eqRefPrefix: '',
        eqRefSuffix: '',
        noteTitleInEquationLink: false
      } as Partial<PluginSettings>
    } as unknown as LatexReferencer;

    const provider = new LatexLinkProvider(mockPlugin);
    const result = provider.provide({ path: '', subpath: '#^eq-mhvg3tea' }, targetFile, null, {
      path: 'note.md',
      content
    });

    expect(result).toBe('(1)');
  });

  it('LatexLinkProvider resolves aliased local links when getFirstLinkpathDest returns null', () => {
    const content = [
      '$$',
      'F = ma',
      '% id: eq-newton1',
      '$$',
      '',
      'See [[#^eq-newton1|Newton]].'
    ].join('\n');

    const mockApp = MockAppBuilder.make().file('note.md', new FileBuilder().text(content)).done();

    const targetFile = mockApp.vault.getFileByPath('note.md');
    expect(targetFile).toBeInstanceOf(TFile);
    if (!targetFile) return;

    jest.spyOn(mockApp.metadataCache, 'getFirstLinkpathDest').mockReturnValue(null);
    (mockApp.workspace as unknown as Record<string, unknown>).getActiveViewOfType = jest.fn(
      () => null
    );

    const mockPlugin = {
      app: mockApp,
      settings: {
        numberOnlyReferencedEquations: true,
        eqNumberPrefix: '',
        eqNumberSuffix: '',
        eqNumberInit: 1,
        eqNumberStyle: 'arabic',
        eqRefPrefix: '',
        eqRefSuffix: '',
        noteTitleInEquationLink: false
      } as Partial<PluginSettings>
    } as unknown as LatexReferencer;

    const provider = new LatexLinkProvider(mockPlugin);
    const result = provider.provide({ path: '', subpath: '#^eq-newton1' }, targetFile, null, {
      path: 'note.md',
      content
    });

    expect(result).toBe('(1)');
  });

  it('H1: forEachEquationLinkRange ignores inline code spans and escaped \\[[ links', async () => {
    const { EditorState } = await import('@codemirror/state');
    const { forEachEquationLinkRange } =
      await import('../src/core/linker/live-preview-link-renderer');
    const doc = 'Code `[[#^eq-1]]` and escaped \\[[#^eq-2]] and real [[#^eq-3]].';
    const state = EditorState.create({ doc });
    const found: string[] = [];
    forEachEquationLinkRange(state, 0, doc.length, (_from, _to, linkText) => {
      found.push(linkText);
    });
    expect(found).toEqual(['#^eq-3']);
  });
});
