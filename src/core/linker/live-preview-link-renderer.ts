import { editorLivePreviewField, finishRenderMath, editorInfoField } from 'obsidian';
import { EditorSelection, EditorState, RangeSetBuilder, Extension, Prec } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  ViewUpdate,
  EditorView,
  ViewPlugin,
  PluginValue,
  WidgetType
} from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { getMathLink, renderMathLinkContent } from './helper';
import LatexReferencer from 'main';

/**
 * Check if the given EditorSelection has an overlap with a range.
 */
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
 * Iterate over all complete `[[...#^eq-...]]` internal links in `[from, to]`,
 * yielding the full wikilink span `[startNode.from, endNode.to]` (including `[[` and `]]`).
 */
function forEachEquationLinkRange(
  state: EditorState,
  from: number,
  to: number,
  callback: (fullFrom: number, fullTo: number, linkText: string) => boolean | void
): void {
  syntaxTree(state).iterate({
    from,
    to,
    enter: node => {
      if (node.name.includes('hmd-internal-link')) {
        const linkNode = node.node;
        const startNode = linkNode.prevSibling;
        const endNode = linkNode.nextSibling;

        if (
          startNode?.name.includes('formatting-link-start') &&
          endNode?.name.includes('formatting-link-end')
        ) {
          const linkText = state.sliceDoc(linkNode.from, linkNode.to);
          if (linkText.includes('#^eq-')) {
            return callback(startNode.from, endNode.to, linkText);
          }
        }
      }
    }
  });
}

/** Given a LatexReferencer plugin instance, create a CodeMirror6 view plugin that renders equation links. */
export const createLivePreviewLinkRendererPlugin = (plugin: LatexReferencer): Extension => {
  const { app } = plugin;

  class MathWidget extends WidgetType {
    constructor(
      public outLinkText: string,
      public outLinkMathLink: string,
      public sourcePath: string
    ) {
      super();
    }

    eq(other: MathWidget) {
      return (
        this.outLinkText === other.outLinkText &&
        this.outLinkMathLink === other.outLinkMathLink &&
        this.sourcePath === other.sourcePath
      );
    }

    toDOM() {
      const mathLinkEl = createSpan();
      const hasInlineMath = renderMathLinkContent(this.outLinkMathLink, mathLinkEl);
      if (hasInlineMath) {
        const mathJax = (window as typeof window & { MathJax?: { chtmlStylesheet?: unknown } })
          .MathJax;
        if (mathJax && typeof mathJax.chtmlStylesheet === 'function') {
          void finishRenderMath();
        }
      }
      mathLinkEl.addClass('cm-underline');
      mathLinkEl.setAttribute('draggable', 'true');

      const mathLinkWrapper = createSpan();
      mathLinkWrapper.addClass('cm-hmd-internal-link');
      mathLinkWrapper.appendChild(mathLinkEl);

      mathLinkWrapper.onclick = (evt: MouseEvent) => {
        evt.preventDefault();
        void app.workspace.openLinkText(
          this.outLinkText,
          this.sourcePath,
          evt.ctrlKey || evt.metaKey
        );
      };

      mathLinkWrapper.onmousedown = (evt: MouseEvent) => {
        if (evt.button === 1) evt.preventDefault();
      };

      mathLinkWrapper.onauxclick = (evt: MouseEvent) => {
        if (evt.button === 1) {
          void app.workspace.openLinkText(this.outLinkText, this.sourcePath, true);
        }
      };

      return mathLinkWrapper;
    }
  }

  const viewPlugin = ViewPlugin.fromClass(
    class implements PluginValue {
      decorations!: DecorationSet;

      constructor(view: EditorView) {
        this.buildDecorations(view);
      }

      update(update: ViewUpdate) {
        const treeChanged = syntaxTree(update.startState) !== syntaxTree(update.state);
        const modeChanged =
          update.startState.field(editorLivePreviewField) !==
          update.state.field(editorLivePreviewField);
        let shouldRebuild =
          update.docChanged || update.viewportChanged || treeChanged || modeChanged;
        if (!shouldRebuild && update.selectionSet) {
          shouldRebuild = this.selectionIntersectsLink(update);
        }
        if (shouldRebuild) {
          this.buildDecorations(update.view);
        }
      }

      selectionIntersectsLink(update: ViewUpdate): boolean {
        const { state, startState } = update;
        const checkSelection = (sel: EditorSelection, st: EditorState) => {
          let intersects = false;
          forEachEquationLinkRange(
            st,
            update.view.viewport.from,
            update.view.viewport.to,
            (fullFrom, fullTo) => {
              if (selectionAndRangeOverlap(sel, fullFrom, fullTo)) {
                intersects = true;
                return false;
              }
            }
          );
          return intersects;
        };

        return (
          checkSelection(update.startState.selection, startState) ||
          checkSelection(update.state.selection, state)
        );
      }

      buildDecorations(view: EditorView): void {
        const { state } = view;

        if (!state.field(editorLivePreviewField)) {
          this.decorations = Decoration.none;
          return;
        }

        const file = state.field(editorInfoField).file;
        const sourcePath = file?.path ?? '';
        if (!sourcePath) {
          this.decorations = Decoration.none;
          return;
        }

        const builder = new RangeSetBuilder<Decoration>();
        let docContent: string | undefined;

        for (const { from, to } of view.visibleRanges) {
          forEachEquationLinkRange(state, from, to, (fullFrom, fullTo, linkText) => {
            docContent ??= state.doc.toString();
            const outLinkMathLink = getMathLink(plugin, linkText, sourcePath, docContent);

            if (
              outLinkMathLink &&
              !selectionAndRangeOverlap(state.selection, fullFrom, fullTo)
            ) {
              builder.add(
                fullFrom,
                fullTo,
                Decoration.replace({
                  widget: new MathWidget(linkText, outLinkMathLink, sourcePath)
                })
              );
            }
          });
        }

        this.decorations = builder.finish();
      }
    },
    { decorations: v => v.decorations }
  );
  return Prec.highest(viewPlugin);
};
