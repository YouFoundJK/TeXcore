import {
  parseLinktext,
  resolveSubpath,
  renderMath,
  HeadingSubpathResult,
  BlockSubpathResult
} from 'obsidian';
import type LatexReferencer from 'main';
import { LinkSourceContext } from './provider-link-render';
import { LatexLinkProvider, ResolvedMathLink } from './latex-provider';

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
 * Resolves both the display text and effective navigation linktext for an equation reference.
 * For short-form supplement links (`[[#^eq-supp]]`), `resolvedLinktext` points to the
 * supplement file so clicks and hover previews navigate to the right note.
 */
export function resolveMathLink(
  plugin: LatexReferencer,
  targetLink: string,
  sourcePath: string,
  sourceContent?: string
): ResolvedMathLink | null {
  const rawTarget = targetLink.split('|')[0].trim();
  const { path, subpath } = parseLinktext(rawTarget);

  const targetFile = path
    ? plugin.app.metadataCache.getFirstLinkpathDest(path, sourcePath)
    : (plugin.app.vault?.getFileByPath?.(sourcePath) ??
      plugin.app.metadataCache.getFirstLinkpathDest(path, sourcePath));

  const cache = targetFile ? plugin.app.metadataCache.getFileCache(targetFile) : null;
  const subpathResult = cache ? resolveSubpath(cache, subpath) : null;
  const sourceContext: LinkSourceContext = { path: sourcePath, content: sourceContent };

  for (const provider of plugin.internalProviders) {
    if (provider instanceof LatexLinkProvider) {
      const detailed = provider.provideDetailed(
        { path, subpath },
        targetFile,
        subpathResult as HeadingSubpathResult | BlockSubpathResult | null,
        sourceContext
      );
      if (detailed) {
        return detailed;
      }
    } else {
      const provided = provider.provide(
        { path, subpath },
        targetFile,
        subpathResult as HeadingSubpathResult | BlockSubpathResult | null,
        sourceContext
      );
      if (provided) {
        return { displayText: provided, resolvedLinktext: rawTarget };
      }
    }
  }

  return null;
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
  return resolveMathLink(plugin, targetLink, sourcePath, sourceContent)?.displayText ?? '';
}
export {};
