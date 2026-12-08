import {
  TFile,
  getLinkpath,
  MarkdownRenderChild,
  MarkdownPostProcessor,
  MarkdownPostProcessorContext,
  finishRenderMath
} from 'obsidian';
import { getMathLink, renderMathLinkContent } from './helper';
import LatexReferencer from 'main';

export class LatexRenderChild extends MarkdownRenderChild {
  readonly targetFile: TFile | null;

  constructor(
    containerEl: HTMLElement,
    public plugin: LatexReferencer,
    public sourcePath: string,
    public targetLink: string
  ) {
    super(containerEl);
    this.targetFile = this.plugin.app.metadataCache.getFirstLinkpathDest(
      getLinkpath(this.targetLink),
      this.sourcePath
    );
  }

  onload(): void {
    this.update();
  }

  update(): void {
    const mathLink = getMathLink(this.plugin, this.targetLink, this.sourcePath);

    if (mathLink) {
      // The containerEl is now the link element itself
      const linkEl = this.containerEl;
      if (renderMathLinkContent(mathLink, linkEl)) {
        void finishRenderMath();
      }
    }
  }
}

/**
 * Manually process a single internal link element, creating a LatexRenderChild
 * and calling onload() to render the equation number. Used by the DOM observer
 * to handle links inside dynamically rendered callouts.
 */
export const processInternalLink = (
  link: HTMLAnchorElement,
  plugin: LatexReferencer,
  sourcePath: string
) => {
  if (link.classList.contains('math-link-processed')) return;
  const dataHref = link.getAttribute('data-href');
  if (dataHref && dataHref.includes('#^eq-')) {
    link.classList.add('math-link-processed');
    const child = new LatexRenderChild(link, plugin, sourcePath, dataHref);
    child.onload();
  }
};

export const CustomMathLinksProcessor = (plugin: LatexReferencer): MarkdownPostProcessor => {
  return (element: HTMLElement, context: MarkdownPostProcessorContext) => {
    const links = element.querySelectorAll<HTMLAnchorElement>('a.internal-link');
    for (const link of links) {
      if (link.classList.contains('math-link-processed')) continue;
      const dataHref = link.getAttribute('data-href');

      if (dataHref && dataHref.includes('#^eq-')) {
        link.classList.add('math-link-processed');
        context.addChild(new LatexRenderChild(link, plugin, context.sourcePath, dataHref));
      }
    }
  };
};
export {};
