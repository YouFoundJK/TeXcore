/**
 * DOM Observer for Callout & Table Equation Links
 *
 * When Obsidian renders a callout or table widget in Live Preview, it replaces
 * CodeMirror content with a native HTML Block Widget bypassing inline ViewPlugins
 * and MarkdownPostProcessor hooks. This observer watches all workspace windows
 * (including popouts), re-evaluates equation links in callouts and tables, and
 * sanitizes table math errors without blocking or leaking timers.
 */

import type LatexReferencer from 'main';
import { processInternalLink } from './reading-view-linker';
import { fixMathBrInContainer } from '../equations/reading-view-equations';
import { enhanceHtmlTablesInContainer } from '../../features/table-merge/html-table-renderer';
import { isHtmlElement } from 'utils/obsidian';
import { registerWindowTracker, resolveDomSourcePath } from 'utils/cm-utils';

function processEquationLinksInElement(node: HTMLElement, plugin: LatexReferencer): void {
  let sourcePath: string | undefined;

  const ensureSourcePath = () => {
    if (!sourcePath) {
      sourcePath = resolveDomSourcePath(node, plugin.app);
    }
  };

  const equationLinks = node.querySelectorAll?.<HTMLAnchorElement>('a.internal-link');
  if (equationLinks && equationLinks.length > 0) {
    for (const link of Array.from(equationLinks)) {
      const dataHref = link.getAttribute('data-href');
      if (dataHref && dataHref.includes('#^eq-')) {
        ensureSourcePath();
        if (sourcePath) {
          processInternalLink(link, plugin, sourcePath);
        }
      }
    }
  }

  if (node.matches && node.matches('a.internal-link')) {
    const dataHref = node.getAttribute('data-href');
    if (dataHref && dataHref.includes('#^eq-')) {
      ensureSourcePath();
      if (sourcePath) {
        processInternalLink(node as HTMLAnchorElement, plugin, sourcePath);
      }
    }
  }
}

function scanExistingCallouts(doc: Document, plugin: LatexReferencer): void {
  const calloutBlocks = doc.querySelectorAll('.cm-embed-block.cm-callout');
  for (const block of Array.from(calloutBlocks)) {
    if (isHtmlElement(block)) {
      processEquationLinksInElement(block, plugin);
    }
  }
}

function scanExistingTables(doc: Document, plugin: LatexReferencer): void {
  const tableBlocks = doc.querySelectorAll('.cm-table-widget, .markdown-rendered table');
  for (const block of Array.from(tableBlocks)) {
    if (isHtmlElement(block)) {
      processEquationLinksInElement(block, plugin);
      void enhanceHtmlTablesInContainer(block, plugin);
      fixMathBrInContainer(block);
    }
  }
}

function scanDocument(doc: Document, plugin: LatexReferencer): void {
  scanExistingCallouts(doc, plugin);
  scanExistingTables(doc, plugin);
}

/**
 * Sets up multi-window MutationObservers to detect callout & table rendering
 * and reprocess equation links within them.
 */
export function setupDOMObserver(plugin: LatexReferencer): () => void {
  const trackedDocs = new Set<Document>();
  const pendingTimeouts = new Set<{ win: Window; id: number }>();
  const pendingRafs = new Map<Window, number>();
  const pendingNodesByWin = new Map<Window, Set<HTMLElement>>();

  const scheduleTimeout = (win: Window, fn: () => void, ms: number) => {
    const entry = { win, id: 0 };
    entry.id = win.setTimeout(() => {
      pendingTimeouts.delete(entry);
      fn();
    }, ms);
    pendingTimeouts.add(entry);
  };

  const cleanupWindows = registerWindowTracker(plugin, win => {
    const doc = win.document;
    trackedDocs.add(doc);
    const pendingNodes = new Set<HTMLElement>();
    pendingNodesByWin.set(win, pendingNodes);

    const observer = new MutationObserver(mutations => {
      let addedAny = false;
      for (const mutation of mutations) {
        if (mutation.type !== 'childList') continue;
        for (const node of Array.from(mutation.addedNodes)) {
          if (!isHtmlElement(node)) continue;
          processEquationLinksInElement(node, plugin);
          const mightContainMath =
            node.matches?.('.cm-table-widget, table, .math, mjx-container, mjx-merror') ||
            node.querySelector?.('.cm-table-widget, table, .math, mjx-container, mjx-merror') !==
              null;
          if (mightContainMath) {
            pendingNodes.add(node);
            addedAny = true;
          }
        }
      }

      if (addedAny && !pendingRafs.has(win)) {
        const rafId = win.requestAnimationFrame(() => {
          pendingRafs.delete(win);
          const batch = Array.from(pendingNodes);
          pendingNodes.clear();
          for (const node of batch) {
            if (node.isConnected) {
              processEquationLinksInElement(node, plugin);
              void enhanceHtmlTablesInContainer(node, plugin);
              fixMathBrInContainer(node);
            }
          }
          scheduleTimeout(
            win,
            () => {
              for (const node of batch) {
                if (node.isConnected) {
                  processEquationLinksInElement(node, plugin);
                  void enhanceHtmlTablesInContainer(node, plugin);
                  fixMathBrInContainer(node);
                }
              }
            },
            120
          );
        });
        pendingRafs.set(win, rafId);
      }
    });

    observer.observe(doc.body, { childList: true, subtree: true });
    scheduleTimeout(win, () => scanDocument(doc, plugin), 250);

    return () => {
      observer.disconnect();
      trackedDocs.delete(doc);
      pendingNodes.clear();
      pendingNodesByWin.delete(win);
      const rafId = pendingRafs.get(win);
      if (rafId !== undefined) {
        win.cancelAnimationFrame(rafId);
        pendingRafs.delete(win);
      }
    };
  });

  const scanAllDocs = () => {
    for (const doc of trackedDocs) {
      scanDocument(doc, plugin);
    }
  };

  const leafChangeRef = plugin.app.workspace.on('active-leaf-change', () => {
    scheduleTimeout(window, scanAllDocs, 150);
  });
  const fileOpenRef = plugin.app.workspace.on('file-open', () => {
    scheduleTimeout(window, scanAllDocs, 150);
  });
  const unsubscribeCache = plugin.vaultCache?.onUpdate(() => {
    scheduleTimeout(window, scanAllDocs, 50);
  });

  return () => {
    cleanupWindows();
    plugin.app.workspace.offref(leafChangeRef);
    plugin.app.workspace.offref(fileOpenRef);
    unsubscribeCache?.();
    for (const entry of pendingTimeouts) {
      entry.win.clearTimeout(entry.id);
    }
    pendingTimeouts.clear();
  };
}
