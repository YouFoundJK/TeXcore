import { finishRenderMath, renderMath } from 'obsidian';
import { EquationBlock } from 'types';
import { cleanMathBrTags, hasMathBrTag, stripTopLevelNonStarredTags } from 'utils/parse';
import { resetMathJaxLabels, sanitizeTableMath } from 'utils/math-table-sanitizer';
import { computeSafeTagUpdate } from './tag-updater';

export const EQUATION_NUMBER_CLS = 'texcore-equation-number';
export const HAS_EQUATION_NUMBER_CLS = 'texcore-has-equation-number';

function removeEquationBadge(badgeHostEl: HTMLElement): void {
  const existing = badgeHostEl.querySelectorAll(
    `.${EQUATION_NUMBER_CLS}, .math-booster-equation-number`
  );
  existing.forEach(el => el.remove());
  badgeHostEl.classList.remove(HAS_EQUATION_NUMBER_CLS, 'math-booster-has-equation-number');
}

function upsertEquationBadge(badgeHostEl: HTMLElement, printName: string): void {
  badgeHostEl.classList.add(HAS_EQUATION_NUMBER_CLS);
  const existing = badgeHostEl.querySelector<HTMLElement>(`.${EQUATION_NUMBER_CLS}`);
  if (existing) {
    if (existing.textContent !== printName) {
      existing.textContent = printName;
    }
    return;
  }

  const doc = badgeHostEl.ownerDocument;
  const badge = doc.createElement('span');
  badge.className = EQUATION_NUMBER_CLS;
  badge.setAttribute('contenteditable', 'false');
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = printName;
  badgeHostEl.appendChild(badge);
}

function prepareLatexForDomRender(mathEl: HTMLElement, latex: string): string {
  const inTable = Boolean(mathEl.closest('table, td, th, .cm-table-widget'));
  if (!inTable) return latex;
  let cleaned = latex;
  if (hasMathBrTag(cleaned)) {
    cleaned = sanitizeTableMath(cleaned).cleanLatex || cleanMathBrTags(cleaned);
  }
  return cleaned.replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
}

function promoteSubsidiaryEnvForSubEquations(baseLatex: string): string {
  const trimmed = baseLatex.trim();
  const match = trimmed.match(/^\\begin\{(aligned|gathered)\}([\s\S]*)\\end\{\1\}([\s\S]*)$/);
  if (!match) return baseLatex;
  const trailing = match[3]
    .replace(/%[^\n]*/g, '')
    .replace(/\\label\{[^{}]*\}/g, '')
    .trim();
  if (trailing.length > 0) return baseLatex;
  const targetEnv = match[1] === 'aligned' ? 'align' : 'gather';
  return `\\begin{${targetEnv}}${match[2]}\\end{${targetEnv}}${match[3]}`;
}

function replaceMathJaxContent(mathEl: HTMLElement, rawLatex: string): boolean {
  try {
    const latex = prepareLatexForDomRender(mathEl, rawLatex);
    resetMathJaxLabels(mathEl.ownerDocument.defaultView);
    const newMjx = renderMath(latex, true);
    if (newMjx.querySelector('mjx-merror, [data-mjx-error], .mjx-error')) {
      return false;
    }

    const currentMjx = mathEl.querySelector('mjx-container');
    if (currentMjx) {
      currentMjx.replaceWith(newMjx);
    } else if (mathEl.tagName.toLowerCase() === 'mjx-container') {
      mathEl.replaceChildren(...Array.from(newMjx.childNodes));
    } else {
      mathEl.replaceChildren(newMjx);
    }

    void finishRenderMath();
    return true;
  } catch {
    return false;
  }
}

/**
 * Single Source of Truth non-destructive renderer for equation numbers in both
 * Live Preview and Reading View (including callouts, tables, and PDF export).
 *
 * NEVER modifies the user's Markdown source. Any legacy `\tag{N}` or virtual
 * sub-equation `\tag{N.1}` override happens purely on the rendered DOM node.
 */
export function applyVirtualEquationNumber(
  mathEl: HTMLElement,
  eq: EquationBlock | undefined,
  badgeHostEl: HTMLElement = mathEl
): void {
  const hasNativeMjxLabels = Boolean(mathEl.querySelector('mjx-labels, mjx-tag, .mjx-tag'));

  if (!eq || !eq.$printName) {
    removeEquationBadge(badgeHostEl);
    const shouldStripToClean =
      mathEl.hasAttribute('data-texcore-vtag') ||
      Boolean(eq?.$legacyNumericTag && hasNativeMjxLabels);
    if (shouldStripToClean && eq?.$mathText) {
      const cleanLatex = stripTopLevelNonStarredTags(eq.$mathText).trim();
      if (cleanLatex && replaceMathJaxContent(mathEl, cleanLatex)) {
        mathEl.removeAttribute('data-texcore-vtag');
      }
    }
    return;
  }

  // User-authored custom tag (\tag{Euler} or \tag*{*}): leave MathJax native rendering untouched.
  if (eq.$manualTag) {
    removeEquationBadge(badgeHostEl);
    return;
  }

  // Sub-equations mode (e.g. (1.1), (1.2)): render ephemeral virtual tags in DOM only.
  if (eq.$subIndices && eq.$subIndices.size > 0) {
    const vtagKey = `sub:${eq.$printName}:${Array.from(eq.$subIndices)
      .sort((a, b) => a - b)
      .join(',')}`;

    if (mathEl.getAttribute('data-texcore-vtag') === vtagKey) {
      removeEquationBadge(badgeHostEl);
      return;
    }

    const baseLatex = promoteSubsidiaryEnvForSubEquations(
      stripTopLevelNonStarredTags(eq.$mathText)
    );
    const virtualLatex = computeSafeTagUpdate(baseLatex, {
      printName: eq.$printName,
      subIndices: eq.$subIndices
    });

    if (virtualLatex && replaceMathJaxContent(mathEl, virtualLatex)) {
      mathEl.setAttribute('data-texcore-vtag', vtagKey);
      removeEquationBadge(badgeHostEl);
      return;
    }
    // If virtual sub-tagging cannot safely render, fall through to single virtual badge.
  }

  // Standard single equation number (e.g. "(1)", "(A2)").
  const expectedInner = eq.$printName.replace(/^\((.*)\)$/, '$1');
  const prevVtag = mathEl.getAttribute('data-texcore-vtag');

  if (hasNativeMjxLabels || prevVtag) {
    const isStaleLegacyTag = eq.$legacyNumericTag && eq.$legacyNumericTag !== expectedInner;
    const isTransitionFromSub = prevVtag?.startsWith('sub:');
    const needsCleanRerender = isStaleLegacyTag || isTransitionFromSub;

    if (needsCleanRerender) {
      const cleanLatex = stripTopLevelNonStarredTags(eq.$mathText).trim();
      if (cleanLatex && replaceMathJaxContent(mathEl, cleanLatex)) {
        mathEl.removeAttribute('data-texcore-vtag');
        upsertEquationBadge(badgeHostEl, eq.$printName);
        return;
      }
    }

    // Legacy \tag already matches current number: keep MathJax tag cleanly without duplicating badge.
    if (eq.$legacyNumericTag === expectedInner && !isTransitionFromSub) {
      removeEquationBadge(badgeHostEl);
      return;
    }
  }

  upsertEquationBadge(badgeHostEl, eq.$printName);
}
