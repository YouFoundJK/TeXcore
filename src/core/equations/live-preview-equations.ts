import { Extension, StateEffect, StateField, EditorState } from '@codemirror/state';
import { EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { App, editorInfoField, MarkdownView } from 'obsidian';
import type LatexReferencer from 'main';
import { NoteEquationsResult, processNoteEquationsDetailed } from './numbering';
import { findDisplayMathBlocks, MathBlockRange } from 'utils/parse';
import { applyVirtualEquationNumber, EQUATION_NUMBER_CLS } from './virtual-equation-renderer';
import { isElement } from 'utils/obsidian';
import { EquationBlock } from 'types';

export const forceEquationRefreshEffect = StateEffect.define<void>();

/**
 * Triggers a non-destructive virtual equation badge refresh across all open Markdown editors.
 */
export function refreshAllLivePreviewEquations(app: App): void {
  const leaves = app.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    const view = leaf.view;
    if (view instanceof MarkdownView && view.editor) {
      const cm = (view.editor as unknown as { cm?: EditorView }).cm;
      if (cm && typeof cm.dispatch === 'function') {
        cm.dispatch({ effects: forceEquationRefreshEffect.of() });
      }
    }
  }
}

const mathBlockPositionsField = StateField.define<readonly MathBlockRange[]>({
  create(state) {
    return findDisplayMathBlocks(state.doc.toString());
  },
  update(value, tr) {
    if (!tr.docChanged) return value;
    return findDisplayMathBlocks(tr.state.doc.toString());
  }
});

function computeNoteEquations(state: EditorState, plugin: LatexReferencer): NoteEquationsResult {
  const file = state.field(editorInfoField, false)?.file;
  if (!file) {
    return { byId: new Map(), ordered: [] };
  }
  const text = state.doc.toString();
  const mathBlocks = state.field(mathBlockPositionsField);
  return processNoteEquationsDetailed(plugin, file, text, undefined, mathBlocks);
}

function findEquationByOffset(
  ordered: readonly EquationBlock[],
  pos: number
): EquationBlock | undefined {
  let lo = 0;
  let hi = ordered.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const eq = ordered[mid];
    const start = eq.$pos.start.offset;
    const end = eq.$pos.end.offset;
    if (pos < start) {
      hi = mid - 1;
    } else if (pos > end) {
      lo = mid + 1;
    } else {
      return eq;
    }
  }
  return undefined;
}

function isSelfBadgeMutation(mutations: MutationRecord[]): boolean {
  for (const m of mutations) {
    if (m.type !== 'childList') return false;
    const target = m.target;
    if (
      isElement(target) &&
      (target.classList.contains(EQUATION_NUMBER_CLS) || target.closest(`.${EQUATION_NUMBER_CLS}`))
    ) {
      continue;
    }
    const allNodes = [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)];
    if (
      allNodes.length === 0 ||
      allNodes.some(n => !isElement(n) || !n.classList.contains(EQUATION_NUMBER_CLS))
    ) {
      return false;
    }
  }
  return true;
}

function matchWidgetEquations(
  widgetEl: HTMLElement,
  mathEls: HTMLElement[],
  view: EditorView,
  ordered: readonly EquationBlock[],
  byId: Map<string, EquationBlock>
): void {
  let wFrom = 0;
  let wTo = view.state.doc.length;
  try {
    wFrom = view.posAtDOM(widgetEl, 0);
    wTo = view.posAtDOM(widgetEl, widgetEl.childNodes.length);
  } catch {
    // Fallback to document-wide matching by ID.
  }

  const inWidget = ordered.filter(
    eq => eq.$pos.start.offset >= wFrom - 4 && eq.$pos.end.offset <= wTo + 4
  );
  const usedOrdinals = new Set<number>();

  mathEls.forEach(mathEl => {
    let matched: EquationBlock | undefined;
    const parentId = mathEl.parentElement?.id || mathEl.id;
    if (parentId && byId.has(parentId)) {
      matched = byId.get(parentId);
    }

    if (!matched) {
      const dataMath = mathEl.getAttribute('data-math') || '';
      const textContent = mathEl.textContent || '';
      for (const eq of inWidget) {
        if (eq.$ordinal !== undefined && usedOrdinals.has(eq.$ordinal)) continue;
        if (
          (eq.$blockId && (dataMath.includes(eq.$blockId) || textContent.includes(eq.$blockId))) ||
          (eq.$label && (dataMath.includes(eq.$label) || textContent.includes(eq.$label)))
        ) {
          matched = eq;
          break;
        }
      }
    }

    if (!matched) {
      matched = inWidget.find(eq => eq.$ordinal === undefined || !usedOrdinals.has(eq.$ordinal));
    }

    if (matched?.$ordinal !== undefined) {
      usedOrdinals.add(matched.$ordinal);
    }

    applyVirtualEquationNumber(mathEl, matched, mathEl);
  });
}

/**
 * Pure, read-only, non-destructive CodeMirror 6 ViewPlugin that renders dynamic
 * equation numbers as virtual DOM overlays inside Live Preview.
 *
 * NEVER dispatches document edits or injects `\tag{...}` into the user's Markdown.
 */
function createVirtualEquationNumberPlugin(plugin: LatexReferencer): Extension {
  return ViewPlugin.fromClass(
    class {
      private rafId: number | null = null;
      private observer: MutationObserver;
      private disposed = false;

      constructor(private view: EditorView) {
        this.observer = new MutationObserver(mutations => {
          if (this.disposed || isSelfBadgeMutation(mutations)) return;
          this.scheduleApply();
        });
        this.observer.observe(view.contentDOM, { childList: true, subtree: true });
        this.scheduleApply();
      }

      update(update: ViewUpdate): void {
        const hasForceRefresh = update.transactions.some(tr =>
          tr.effects.some(e => e.is(forceEquationRefreshEffect))
        );
        if (
          update.docChanged ||
          update.viewportChanged ||
          update.selectionSet ||
          update.focusChanged ||
          hasForceRefresh
        ) {
          this.scheduleApply();
        }
      }

      private scheduleApply(): void {
        if (this.disposed || this.rafId !== null) return;
        const win = this.view.dom.ownerDocument.defaultView ?? window;
        this.rafId = win.requestAnimationFrame(() => {
          this.rafId = null;
          if (!this.disposed && this.view.dom.isConnected) {
            this.applyNumbers();
          }
        });
      }

      private applyNumbers(): void {
        const { byId, ordered } = computeNoteEquations(this.view.state, plugin);
        const mathBlocks = this.view.contentDOM.querySelectorAll<HTMLElement>('.math.math-block');
        if (mathBlocks.length === 0) return;

        const widgetGroups = new Map<HTMLElement, HTMLElement[]>();

        for (const mathEl of Array.from(mathBlocks)) {
          const widgetHost = mathEl.closest<HTMLElement>(
            '.cm-callout, .cm-table-widget, .texcore-html-table-widget, .latex-referencer-row'
          );
          if (widgetHost) {
            let group = widgetGroups.get(widgetHost);
            if (!group) {
              group = [];
              widgetGroups.set(widgetHost, group);
            }
            group.push(mathEl);
            continue;
          }

          let eq: EquationBlock | undefined;
          try {
            const pos = this.view.posAtDOM(mathEl);
            eq = findEquationByOffset(ordered, pos);
          } catch {
            eq = undefined;
          }

          if (!eq) {
            const dataMath = mathEl.getAttribute('data-math') || '';
            for (const candidate of ordered) {
              if (candidate.$blockId && dataMath.includes(candidate.$blockId)) {
                eq = candidate;
                break;
              }
            }
          }

          applyVirtualEquationNumber(mathEl, eq, mathEl);
        }

        for (const [widgetEl, mathEls] of widgetGroups) {
          matchWidgetEquations(widgetEl, mathEls, this.view, ordered, byId);
        }
      }

      destroy(): void {
        this.disposed = true;
        this.observer.disconnect();
        if (this.rafId !== null) {
          const win = this.view.dom.ownerDocument.defaultView ?? window;
          win.cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      }
    }
  );
}

/** Main export bundling the read-only equation block field and virtual numbering plugin. */
export function createEquationNumberPlugin(plugin: LatexReferencer): Extension {
  return [mathBlockPositionsField, createVirtualEquationNumberPlugin(plugin)];
}

export function resetEquationPluginState(): void {
  // No module-level mutable plugin references to clear anymore.
}
