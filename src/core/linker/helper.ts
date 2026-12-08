import {
  parseLinktext,
  resolveSubpath,
  renderMath,
  HeadingSubpathResult,
  BlockSubpathResult
} from 'obsidian';
import LatexReferencer from 'main';
import { LinkSourceContext } from './provider-link-render';

/**
 * Render a link label string containing optional `$...$` inline math into `containerEl`.
 * Returns `true` if `renderMath()` was invoked (caller should flush with `finishRenderMath()`).
 */
export function renderMathLinkContent(source: string, containerEl: HTMLElement): boolean {
  containerEl.replaceChildren();
  const doc = containerEl.ownerDocument;
  const mathPattern = /\$(.*?[^\s])\$/g;
  let textFrom = 0;
  let hasInlineMath = false;
  let result: RegExpExecArray | null;

  while ((result = mathPattern.exec(source)) !== null) {
    const mathString = result[1];
    const textTo = result.index;
    if (textTo > textFrom) {
      containerEl.appendChild(doc.createTextNode(source.slice(textFrom, textTo)));
    }

    const mathEl = renderMath(mathString, false);
    containerEl.appendChild(mathEl);
    hasInlineMath = true;

    textFrom = mathPattern.lastIndex;
  }

  if (textFrom < source.length) {
    containerEl.appendChild(doc.createTextNode(source.slice(textFrom)));
  }

  return hasInlineMath;
}

/**
 * Iterates through the internal providers to get the display text for a given link.
 */
export function getMathLink(
  plugin: LatexReferencer,
  targetLink: string,
  sourcePath: string,
  sourceContent?: string
): string {
  const { path, subpath } = parseLinktext(targetLink);

  const targetFile = plugin.app.metadataCache.getFirstLinkpathDest(path, sourcePath);
  // Note: We don't need the sourceFile for our provider, so we can omit it.

  const cache = targetFile ? plugin.app.metadataCache.getFileCache(targetFile) : null;
  const subpathResult = cache ? resolveSubpath(cache, subpath) : null;
  const sourceContext: LinkSourceContext = { path: sourcePath, content: sourceContent };

  for (const provider of plugin.internalProviders) {
    const provided = provider.provide(
      { path, subpath },
      targetFile,
      subpathResult as HeadingSubpathResult | BlockSubpathResult | null,
      sourceContext
    );
    if (provided) {
      return provided;
    }
  }

  return '';
}
export {};
