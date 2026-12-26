import {
  App,
  Keymap,
  editorLivePreviewField,
  finishRenderMath,
  editorInfoField,
  loadMathJax,
  MarkdownView
} from 'obsidian';
import {
  EditorSelection,
  EditorState,
  RangeSetBuilder,
  Extension,
  Prec,
  StateEffect
} from '@codemirror/state';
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
import { resolveMathLink, renderMathLinkContent } from './helper';
import { selectionAndRangeOverlap } from 'utils/cm-utils';
import { isEscapedAt } from 'utils/parse';
import type LatexReferencer from 'main';

export const forceLinkRefreshEffect = StateEffect.define<void>();

/**
 * Triggers a live decoration rebuild for equation reference links across all open Markdown editors.
 */
export function refreshAllLivePreviewLinks(app: App): void {
  const leaves = app.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    const view = leaf.view;
    if (view instanceof MarkdownView && view.editor) {
      const cm = (view.editor as unknown as { cm?: EditorView }).cm;
      if (cm && typeof cm.dispatch === 'function') {
        cm.dispatch({ effects: forceLinkRefreshEffect.of() });
      }
    }
  }
}

interface LinkSpan {
  from: number;
  to: number;
  targetLink: string;
}

function isInsideSkippedSyntaxNode(state: EditorState, pos: number): boolean {
  const tree = syntaxTree(state);
  if (tree.length < pos) return false;
  let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, 1);
  while (node) {
    if (/code|math|comment|frontmatter/i.test(node.name)) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

function findMarkdownViewForEditor(app: App, view: EditorView): MarkdownView | null {
  const leaves = app.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    if (leaf.view instanceof MarkdownView && leaf.view.containerEl?.contains(view.dom)) {
      return leaf.view;
    }
  }
  return app.workspace?.getActiveViewOfType?.(MarkdownView) ?? null;
}

/**
 * Collects all complete `[[...#^eq-...]]` (including multi-token cross-note links
 * and `|alias` links) in `[from, to]`. Uses Lezer syntax tree scanning first, and
 * falls back to line-local scanning when Lezer hasn't finished parsing a newly loaded line,
 * strictly skipping code blocks, inline code, math, comments, and escaped `\[[`.
 */
export function forEachEquationLinkRange(
  state: EditorState,
  from: number,
  to: number,
  callback: (fullFrom: number, fullTo: number, linkText: string) => boolean | void
): void {
  const seen = new Set<string>();
  const spans: LinkSpan[] = [];

  syntaxTree(state).iterate({
    from,
    to,
    enter: node => {
      if (node.name.includes('formatting-link-start')) {
        const startText = state.sliceDoc(node.from, node.to);
        if (startText !== '[[') return;

        const lineEnd = state.doc.lineAt(node.from).to;
        let cur = node.node.nextSibling;
        while (cur && cur.to <= lineEnd) {
          if (cur.name.includes('formatting-link-start')) {
            break;
          }
          if (cur.name.includes('formatting-link-end')) {
            const endText = state.sliceDoc(cur.from, cur.to);
            if (endText === ']]') {
              const rawInner = state.sliceDoc(node.to, cur.from);
              const targetPart = rawInner.split('|')[0].trim();
              if (/#\^eq-[\w.-]+/.test(targetPart)) {
                const key = `${node.from}:${cur.to}`;
                if (!seen.has(key)) {
                  seen.add(key);
                  spans.push({ from: node.from, to: cur.to, targetLink: targetPart });
                }
              }
            }
            break;
          }
          cur = cur.nextSibling;
        }
      }
    }
  });

  // Fallback: catch links on lines Lezer's incremental parser has not yet tokenized
  // (e.g. initial note open / fast scroll / multi-token links).
  const startLine = state.doc.lineAt(Math.max(0, from)).number;
  const endLine = state.doc.lineAt(Math.min(state.doc.length, to)).number;
  const linkRe = /\[\[([^\]\n|]*#\^eq-[\w.-]+)(?:\|[^\]\n]*)?\]\]/g;

  for (let ln = startLine; ln <= endLine; ln++) {
    const line = state.doc.line(ln);
    if (!line.text.includes('#^eq-')) continue;
    linkRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(line.text)) !== null) {
      if (isEscapedAt(line.text, m.index)) continue;
      const spanFrom = line.from + m.index;
      const spanTo = spanFrom + m[0].length;
      if (spanTo < from || spanFrom > to) continue;

      // Inline backtick guard even when Lezer hasn't parsed the full line yet.
      const beforeOnLine = line.text.slice(0, m.index);
      const afterOnLine = line.text.slice(m.index + m[0].length);
      const ticksBefore = (beforeOnLine.match(/`/g) ?? []).length;
      if (ticksBefore % 2 === 1 && afterOnLine.includes('`')) continue;

      if (isInsideSkippedSyntaxNode(state, spanFrom)) continue;

      const key = `${spanFrom}:${spanTo}`;
      if (!seen.has(key)) {
        seen.add(key);
        spans.push({ from: spanFrom, to: spanTo, targetLink: m[1].trim() });
      }
    }
  }

  spans.sort((a, b) => a.from - b.from || a.to - b.to);

  for (const span of spans) {
    const res = callback(span.from, span.to, span.targetLink);
    if (res === false) {
      return;
    }
  }
}

/** Given a LatexReferencer plugin instance, create a CodeMirror 6 ViewPlugin that renders equation links. */
export const createLivePreviewLinkRendererPlugin = (plugin: LatexReferencer): Extension => {
  const { app } = plugin;

  class MathWidget extends WidgetType {
    constructor(
      public resolvedLinkText: string,
      public outLinkMathLink: string,
      public sourcePath: string
    ) {
      super();
    }

    eq(other: MathWidget) {
      return (
        this.resolvedLinkText === other.resolvedLinkText &&
        this.outLinkMathLink === other.outLinkMathLink &&
        this.sourcePath === other.sourcePath
      );
    }

    toDOM(view: EditorView) {
      const doc = view.dom.ownerDocument;
      const win = doc.defaultView ?? window;

      const mathLinkEl = doc.createElement('span');
      const hasInlineMath = renderMathLinkContent(this.outLinkMathLink, mathLinkEl);
      if (hasInlineMath) {
        const mathJax = (win as typeof win & { MathJax?: { chtmlStylesheet?: unknown } }).MathJax;
        if (mathJax && typeof mathJax.chtmlStylesheet === 'function') {
          void finishRenderMath();
        } else {
          void loadMathJax().then(() => finishRenderMath());
        }
      }
      mathLinkEl.classList.add('cm-underline');
      mathLinkEl.setAttribute('draggable', 'true');

      const mathLinkWrapper = doc.createElement('span');
      mathLinkWrapper.classList.add('cm-hmd-internal-link');
      mathLinkWrapper.dataset.href = this.resolvedLinkText;
      mathLinkWrapper.appendChild(mathLinkEl);

      // Prevent CM6 from moving the selection inside [fullFrom, fullTo] and detaching this
      // widget on mousedown before `click` can fire. Hold Alt+Click or use arrow keys to edit.
      mathLinkWrapper.onmousedown = (evt: MouseEvent) => {
        if ((evt.button === 0 && !evt.altKey) || evt.button === 1) {
          evt.preventDefault();
          evt.stopPropagation();
        }
      };

      mathLinkWrapper.onclick = (evt: MouseEvent) => {
        if (evt.altKey) return;
        evt.preventDefault();
        evt.stopPropagation();
        void app.workspace.openLinkText(
          this.resolvedLinkText,
          this.sourcePath,
          Keymap.isModEvent(evt)
        );
      };

      mathLinkWrapper.onauxclick = (evt: MouseEvent) => {
        if (evt.button === 1) {
          evt.preventDefault();
          evt.stopPropagation();
          void app.workspace.openLinkText(this.resolvedLinkText, this.sourcePath, true);
        }
      };

      mathLinkWrapper.onmouseover = (evt: MouseEvent) => {
        app.workspace.trigger('hover-link', {
          event: evt,
          source: 'preview',
          hoverParent: findMarkdownViewForEditor(app, view),
          targetEl: mathLinkWrapper,
          linktext: this.resolvedLinkText,
          sourcePath: this.sourcePath
        });
      };

      return mathLinkWrapper;
    }
  }

  const viewPlugin = ViewPlugin.fromClass(
    class implements PluginValue {
      decorations!: DecorationSet;
      private lastSourcePath = '';

      constructor(view: EditorView) {
        this.buildDecorations(view);
      }

      update(update: ViewUpdate) {
        const treeChanged = syntaxTree(update.startState) !== syntaxTree(update.state);
        const modeChanged =
          update.startState.field(editorLivePreviewField) !==
          update.state.field(editorLivePreviewField);
        const currentSourcePath = update.state.field(editorInfoField, false)?.file?.path ?? '';
        const fileChanged = currentSourcePath !== this.lastSourcePath;
        const forceRefresh = update.transactions.some(tr =>
          tr.effects.some(e => e.is(forceLinkRefreshEffect))
        );

        let shouldRebuild =
          update.docChanged ||
          update.viewportChanged ||
          treeChanged ||
          modeChanged ||
          fileChanged ||
          forceRefresh;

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

        const file = state.field(editorInfoField, false)?.file;
        const sourcePath = file?.path ?? '';
        this.lastSourcePath = sourcePath;

        if (!sourcePath) {
          this.decorations = Decoration.none;
          return;
        }

        const builder = new RangeSetBuilder<Decoration>();
        let docContent: string | undefined;

        for (const { from, to } of view.visibleRanges) {
          forEachEquationLinkRange(state, from, to, (fullFrom, fullTo, linkText) => {
            docContent ??= state.doc.toString();
            const resolved = resolveMathLink(plugin, linkText, sourcePath, docContent);

            if (resolved && !selectionAndRangeOverlap(state.selection, fullFrom, fullTo)) {
              builder.add(
                fullFrom,
                fullTo,
                Decoration.replace({
                  widget: new MathWidget(
                    resolved.resolvedLinktext,
                    resolved.displayText,
                    sourcePath
                  )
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
