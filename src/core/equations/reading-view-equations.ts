/**
 * Display dynamic virtual equation numbers in Reading View, embeds, hover preview, and PDF export.
 */

import { MarkdownPostProcessor, MarkdownView, TFile } from 'obsidian';
import type LatexReferencer from 'main';
import { processNoteEquationsDetailed } from './numbering';
import { EquationBlock } from 'types';
import { cleanMathBrTags, hasMathBrTag } from 'utils/parse';
import { fixMathInTableElement } from '../../utils/math-table-sanitizer';
import { applyVirtualEquationNumber } from './virtual-equation-renderer';
import { waitForPendingTableRenders } from '../../features/table-merge/html-table-renderer';
import { getLiveOrCachedFileText } from '../vault-cache';

/**
 * Surgical table-only fix for `<br>` / `&lt;br&gt;` inside rendered MathJax containers.
 * Only operates on table cells (`td`, `th`) so legitimate `<br>`-like math expressions
 * outside tables are never altered.
 */
export function fixMathBrInContainer(container: HTMLElement): void {
  if (!container) return;

  const tables = container.matches?.('table, .cm-table-widget')
    ? [container]
    : Array.from(container.querySelectorAll<HTMLElement>('table, .cm-table-widget'));

  if (tables.length === 0) return;

  for (const table of tables) {
    const mathEls = table.querySelectorAll<HTMLElement>('.math, [data-math]');
    mathEls.forEach(mathEl => {
      const dataMath = mathEl.getAttribute('data-math');
      if (dataMath && hasMathBrTag(dataMath)) {
        mathEl.setAttribute('data-math', cleanMathBrTags(dataMath));
      }
    });

    fixMathInTableElement(table);
  }
}

function matchEquationsInGroup(
  mathEls: HTMLElement[],
  candidates: readonly EquationBlock[],
  byId: Map<string, EquationBlock>,
  allowDocumentOrderFallback: boolean
): void {
  const usedOrdinals = new Set<number>();

  for (const mathEl of mathEls) {
    let equation: EquationBlock | undefined;

    const ownId = mathEl.id;
    const parentId = mathEl.parentElement?.id;
    if (ownId && byId.has(ownId)) {
      equation = byId.get(ownId);
    } else if (
      parentId &&
      byId.has(parentId) &&
      mathEl.parentElement?.querySelectorAll('.math.math-block').length === 1
    ) {
      equation = byId.get(parentId);
    }

    if (!equation) {
      const dataMath = mathEl.getAttribute('data-math') || '';
      const textContent = mathEl.textContent || '';
      for (const eq of candidates) {
        if (eq.$ordinal !== undefined && usedOrdinals.has(eq.$ordinal)) continue;
        if (
          (eq.$blockId && (dataMath.includes(eq.$blockId) || textContent.includes(eq.$blockId))) ||
          (eq.$label && (dataMath.includes(eq.$label) || textContent.includes(eq.$label)))
        ) {
          equation = eq;
          break;
        }
      }
    }

    if (!equation && allowDocumentOrderFallback) {
      equation = candidates.find(eq => eq.$ordinal === undefined || !usedOrdinals.has(eq.$ordinal));
    }

    if (equation?.$ordinal !== undefined) {
      usedOrdinals.add(equation.$ordinal);
    }

    if (equation?.$blockId) {
      if (!mathEl.id) {
        mathEl.id = equation.$blockId;
      }
      if (
        mathEl.parentElement &&
        !mathEl.parentElement.id &&
        mathEl.parentElement.querySelectorAll('.math.math-block').length === 1
      ) {
        mathEl.parentElement.id = equation.$blockId;
      }
    }

    // Always host the badge on `mathEl` itself so multiple equations inside a shared `<p>`
    // or `<td>` never overwrite or delete each other's badges.
    applyVirtualEquationNumber(mathEl, equation, mathEl);
  }
}

function applyEquationsToReadingRoot(
  rootEl: HTMLElement,
  byId: Map<string, EquationBlock>,
  ordered: readonly EquationBlock[]
): void {
  const mathElements = Array.from(rootEl.querySelectorAll<HTMLElement>('.math.math-block'));
  if (mathElements.length === 0) return;

  const sectionGroups = new Map<string, { start: number; end: number; els: HTMLElement[] }>();
  const unsectioned: HTMLElement[] = [];

  for (const mathEl of mathElements) {
    const startAttr = mathEl.dataset.texcoreLineStart;
    const endAttr = mathEl.dataset.texcoreLineEnd;
    if (startAttr !== undefined && endAttr !== undefined) {
      const start = Number.parseInt(startAttr, 10);
      const end = Number.parseInt(endAttr, 10);
      if (!Number.isNaN(start) && !Number.isNaN(end)) {
        const key = `${start}:${end}`;
        let group = sectionGroups.get(key);
        if (!group) {
          group = { start, end, els: [] };
          sectionGroups.set(key, group);
        }
        group.els.push(mathEl);
        continue;
      }
    }
    unsectioned.push(mathEl);
  }

  for (const group of sectionGroups.values()) {
    const inSection = ordered.filter(
      eq => eq.$pos.start.line >= group.start && eq.$pos.start.line <= group.end
    );
    matchEquationsInGroup(group.els, inSection, byId, true);
  }

  if (unsectioned.length > 0) {
    matchEquationsInGroup(unsectioned, ordered, byId, true);
  }
}

/**
 * Re-applies dynamic equation numbers across all currently mounted Reading View
 * sections for `file` using immutable section line ranges instead of stale ordinals.
 */
export function refreshReadingViewEquationsForFile(
  plugin: LatexReferencer,
  file: TFile,
  content?: string
): void {
  const fileText = content ?? getLiveOrCachedFileText(plugin, file);
  if (fileText === null || fileText === undefined) return;

  const { byId, ordered } = processNoteEquationsDetailed(plugin, file, fileText);
  const leaves = plugin.app.workspace?.getLeavesOfType?.('markdown') ?? [];

  for (const leaf of leaves) {
    const view = leaf.view;
    if (!(view instanceof MarkdownView) || view.file?.path !== file.path) continue;
    const previewEl = view.previewMode?.containerEl;
    if (!previewEl) continue;
    applyEquationsToReadingRoot(previewEl, byId, ordered);
  }
}

/**
 * Refreshes Reading View equation numbers across ALL open Markdown leaves
 * (critical when a backlink or supplement file changes in another pane or hydrates from disk).
 */
export function refreshAllReadingViewEquations(plugin: LatexReferencer): void {
  const leaves = plugin.app.workspace?.getLeavesOfType?.('markdown') ?? [];
  const seenPaths = new Set<string>();
  for (const leaf of leaves) {
    const view = leaf.view;
    if (!(view instanceof MarkdownView) || !view.file) continue;
    if (seenPaths.has(view.file.path)) continue;
    seenPaths.add(view.file.path);
    refreshReadingViewEquationsForFile(plugin, view.file);
  }
}

async function hydrateBacklinkFiles(plugin: LatexReferencer, targetFile: TFile): Promise<void> {
  if (!plugin.vaultCache) return;
  const resolvedLinks = plugin.app.metadataCache?.resolvedLinks || {};
  const toLoad: TFile[] = [];
  for (const [sourcePath, links] of Object.entries(resolvedLinks)) {
    if (sourcePath === targetFile.path) continue;
    if (links[targetFile.path] || links[targetFile.basename]) {
      const srcFile = plugin.app.vault.getFileByPath?.(sourcePath);
      if (srcFile) toLoad.push(srcFile);
    }
  }
  if (toLoad.length > 0) {
    await plugin.vaultCache.ensureFilesLoaded(toLoad);
  }
}

export const createEquationNumberProcessor = (plugin: LatexReferencer): MarkdownPostProcessor => {
  return (el, ctx) => {
    fixMathBrInContainer(el);

    const file = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!(file instanceof TFile)) return;

    const promise = (async () => {
      await waitForPendingTableRenders(el);
      const [content] = await Promise.all([
        plugin.app.vault.cachedRead(file),
        hydrateBacklinkFiles(plugin, file)
      ]);
      plugin.vaultCache?.setText(file.path, content);

      const { byId, ordered } = processNoteEquationsDetailed(plugin, file, content);
      const mathElements = Array.from(el.querySelectorAll<HTMLElement>('.math.math-block'));
      if (mathElements.length === 0) return;

      const sectionGroups = new Map<string, { start: number; end: number; els: HTMLElement[] }>();
      const unsectioned: HTMLElement[] = [];

      for (const mathEl of mathElements) {
        const section = ctx.getSectionInfo(mathEl);
        if (section) {
          mathEl.dataset.texcoreLineStart = String(section.lineStart);
          mathEl.dataset.texcoreLineEnd = String(section.lineEnd);
          const key = `${section.lineStart}:${section.lineEnd}`;
          let group = sectionGroups.get(key);
          if (!group) {
            group = { start: section.lineStart, end: section.lineEnd, els: [] };
            sectionGroups.set(key, group);
          }
          group.els.push(mathEl);
        } else {
          unsectioned.push(mathEl);
        }
      }

      for (const group of sectionGroups.values()) {
        const inSection = ordered.filter(
          eq => eq.$pos.start.line >= group.start && eq.$pos.start.line <= group.end
        );
        matchEquationsInGroup(group.els, inSection, byId, true);
      }

      if (unsectioned.length > 0) {
        matchEquationsInGroup(unsectioned, ordered, byId, true);
      }

      // Ensure untouched sibling sections in Reading View re-sync immediately after this edit.
      refreshReadingViewEquationsForFile(plugin, file, content);
    })();

    const ctxWithPromises = ctx as unknown as { promises?: Promise<unknown>[] };
    if (ctxWithPromises.promises) {
      ctxWithPromises.promises.push(promise);
    }
  };
};
