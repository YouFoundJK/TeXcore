import {
  MarkdownRenderChild,
  MarkdownPostProcessor,
  MarkdownPostProcessorContext,
  finishRenderMath,
  loadMathJax
} from 'obsidian';
import { resolveMathLink, renderMathLinkContent } from './helper';
import type LatexReferencer from 'main';

/**
 * Renders an equation reference anchor element in place.
 * Only marks the element with `math-link-processed` once a non-empty label was actually resolved
 * so transiently unresolved links retry automatically when the cache hydrates.
 */
export function renderEquationAnchorElement(
  linkEl: HTMLAnchorElement,
  plugin: LatexReferencer,
  sourcePath: string,
  targetLink: string
): boolean {
  const rawHref = linkEl.dataset.texcoreRawHref || targetLink;
  if (!linkEl.dataset.texcoreRawHref) {
    linkEl.dataset.texcoreRawHref = rawHref;
  }
  const resolved = resolveMathLink(plugin, rawHref, sourcePath);
  if (!resolved) {
    return false;
  }

  const hasInlineMath = renderMathLinkContent(resolved.displayText, linkEl);
  linkEl.classList.add('math-link-processed');
  linkEl.dataset.texcoreRenderedLabel = resolved.displayText;

  // Redirect short-form supplement links (`[[#^eq-supp]]`) so clicking navigates to the supplement file.
  if (resolved.resolvedLinktext && resolved.resolvedLinktext !== rawHref.split('|')[0].trim()) {
    linkEl.dataset.href = resolved.resolvedLinktext;
    linkEl.setAttribute('href', resolved.resolvedLinktext);
  }

  if (hasInlineMath) {
    const win = linkEl.ownerDocument.defaultView ?? window;
    const mathJax = (win as typeof win & { MathJax?: { chtmlStylesheet?: unknown } }).MathJax;
    if (mathJax && typeof mathJax.chtmlStylesheet === 'function') {
      void finishRenderMath();
    } else {
      void loadMathJax().then(() => finishRenderMath());
    }
  }
  return true;
}

export class LatexRenderChild extends MarkdownRenderChild {
  constructor(
    containerEl: HTMLElement,
    public plugin: LatexReferencer,
    public sourcePath: string,
    public targetLink: string
  ) {
    super(containerEl);
  }

  onload(): void {
    this.update();
    if (this.plugin.vaultCache) {
      this.register(
        this.plugin.vaultCache.onUpdate(() => {
          this.update();
        })
      );
    }
    this.registerEvent(
      this.plugin.app.metadataCache.on('changed', () => {
        this.update();
      })
    );
    this.registerEvent(
      this.plugin.app.metadataCache.on('resolved', () => {
        this.update();
      })
    );
  }

  update(): void {
    const linkEl = this.containerEl as HTMLAnchorElement;
    renderEquationAnchorElement(linkEl, this.plugin, this.sourcePath, this.targetLink);
  }
}

/**
 * Pure helper to process a single internal link element inside dynamically rendered
 * Live Preview callouts or tables (without leaking an orphaned MarkdownRenderChild).
 */
export const processInternalLink = (
  link: HTMLAnchorElement,
  plugin: LatexReferencer,
  sourcePath: string
): boolean => {
  const dataHref = link.getAttribute('data-href');
  if (!dataHref || !dataHref.includes('#^eq-')) {
    return false;
  }
  return renderEquationAnchorElement(link, plugin, sourcePath, dataHref);
};

export const CustomMathLinksProcessor = (plugin: LatexReferencer): MarkdownPostProcessor => {
  return (element: HTMLElement, context: MarkdownPostProcessorContext) => {
    const links = element.querySelectorAll<HTMLAnchorElement>('a.internal-link');
    for (const link of links) {
      const dataHref = link.getAttribute('data-href');
      if (dataHref && dataHref.includes('#^eq-')) {
        context.addChild(new LatexRenderChild(link, plugin, context.sourcePath, dataHref));
      }
    }
  };
};
export {};
