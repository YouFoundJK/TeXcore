/**
 * DOM Observer for Callout Equation Links
 *
 * When Obsidian renders a callout in Live Preview (cursor leaves the callout),
 * it replaces the CodeMirror content with a native HTML Block Widget. This
 * native rendering bypasses MarkdownPostProcessor hooks, so our equation link
 * rendering never fires.
 *
 * Additionally, Obsidian copies the 'math-link-processed' class from the
 * CodeMirror state into the callout HTML, which means we must strip it
 * before reprocessing.
 *
 * This observer watches for DOM mutations and manually processes equation
 * links inside dynamically rendered callout blocks. It also performs an
 * initial scan on setup to catch callouts rendered before the cache was ready.
 */

import { MarkdownView } from 'obsidian';
import LatexReferencer from 'main';
import { processInternalLink } from './reading-view-linker';
import { fixMathBrInContainer } from '../equations/reading-view-equations';
import { enhanceHtmlTablesInContainer } from '../../features/table-merge/html-table-renderer';

/**
 * Process all equation links within a given HTML element, stripping any
 * stale 'math-link-processed' class and reprocessing them.
 */
function processEquationLinksInElement(node: HTMLElement, plugin: LatexReferencer): void {
  let sourcePath: string | undefined = undefined;

  const resolveSourcePath = () => {
    if (sourcePath) return;
    const leaves = plugin.app.workspace.getLeavesOfType('markdown');
    for (const leaf of leaves) {
      if (leaf.view.containerEl.contains(node)) {
        sourcePath = (leaf.view as MarkdownView).file?.path;
        break;
      }
    }
    if (!sourcePath) {
      const active = plugin.app.workspace.getActiveViewOfType(MarkdownView);
      sourcePath = active?.file?.path;
    }
  };

  const equationLinks = node.querySelectorAll?.('a.internal-link');
  if (equationLinks && equationLinks.length > 0) {
    for (let i = 0; i < equationLinks.length; i++) {
      const link = equationLinks[i];
      const dataHref = link.getAttribute('data-href');
      if (dataHref && dataHref.includes('#^eq-')) {
        link.classList.remove('math-link-processed');
        resolveSourcePath();
        if (sourcePath) {
          processInternalLink(link as HTMLAnchorElement, plugin, sourcePath);
        }
      }
    }
  }

  // The node itself could be the link
  if (node.matches && node.matches('a.internal-link')) {
    const dataHref = (node as HTMLAnchorElement).getAttribute('data-href');
    if (dataHref && dataHref.includes('#^eq-')) {
      node.classList.remove('math-link-processed');
      resolveSourcePath();
      if (sourcePath) {
        processInternalLink(node as HTMLAnchorElement, plugin, sourcePath);
      }
    }
  }
}

/**
 * Scan all existing callout blocks in the DOM and process any equation links.
 * This handles callouts that were rendered before the equation cache was ready
 * (e.g., on initial page load).
 */
function scanExistingCallouts(plugin: LatexReferencer): void {
  const calloutBlocks = activeDocument.querySelectorAll('.cm-embed-block.cm-callout');
  for (const block of calloutBlocks) {
    if (block.instanceOf(HTMLElement)) {
      processEquationLinksInElement(block, plugin);
    }
  }
}

/**
 * Scan all existing table blocks in the DOM and fix any broken equation formatting
 * as well as enhance any unrendered HTML tables.
 */
function scanExistingTables(plugin: LatexReferencer): void {
  const tableBlocks = activeDocument.querySelectorAll('.cm-table-widget, .markdown-rendered table');
  for (const block of tableBlocks) {
    if (block.instanceOf(HTMLElement)) {
      void enhanceHtmlTablesInContainer(block, plugin);
      fixMathBrInContainer(block);
    }
  }
}

/**
 * Sets up a MutationObserver on activeDocument.body to detect callout rendering
 * and reprocess equation links within them. Also performs an initial scan
 * after a delay to catch callouts rendered before the cache was ready.
 *
 * @param plugin - The LatexReferencer plugin instance
 * @returns A cleanup function that disconnects the observer
 */
export function setupDOMObserver(plugin: LatexReferencer): () => void {
  const observer = new MutationObserver(mutations => {
    const nodesToFix: HTMLElement[] = [];
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        for (const node of mutation.addedNodes) {
          if (node.instanceOf(HTMLElement)) {
            processEquationLinksInElement(node, plugin);
            const mightContainMath =
              node.matches?.('.cm-table-widget, table, .math, mjx-container, mjx-merror') ||
              node.querySelector?.('.cm-table-widget, table, .math, mjx-container, mjx-merror') !==
                null;
            if (mightContainMath) {
              nodesToFix.push(node);
            }
          }
        }
      }
    }
    if (nodesToFix.length > 0) {
      window.requestAnimationFrame(() => {
        for (const node of nodesToFix) {
          if (node.isConnected) {
            void enhanceHtmlTablesInContainer(node, plugin);
            fixMathBrInContainer(node);
          }
        }
      });
      // Additional delayed check to catch asynchronous MathJax typesetting in Live Preview tables
      window.setTimeout(() => {
        for (const node of nodesToFix) {
          if (node.isConnected) {
            void enhanceHtmlTablesInContainer(node, plugin);
            fixMathBrInContainer(node);
          }
        }
      }, 120);
    }
  });

  observer.observe(activeDocument.body, { childList: true, subtree: true });

  // Initial scan: process callouts and tables that were rendered before the observer
  // started or before the equation cache was ready. We use onLayoutReady
  // to ensure the DOM is fully initialized, plus a small delay.
  plugin.app.workspace.onLayoutReady(() => {
    window.setTimeout(() => {
      scanExistingCallouts(plugin);
      scanExistingTables(plugin);
    }, 1000);
  });

  const leafChangeRef = plugin.app.workspace.on('active-leaf-change', () => {
    window.setTimeout(() => scanExistingTables(plugin), 200);
  });

  return () => {
    observer.disconnect();
    plugin.app.workspace.offref(leafChangeRef);
  };
}
