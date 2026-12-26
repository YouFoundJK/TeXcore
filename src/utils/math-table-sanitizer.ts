/**
 * Sanitizes LaTeX math strings specifically within Markdown table cells.
 * Resolves HTML `<br>` tags, line-breaks inside environments, MathJax 4 label placement,
 * and re-renders MathJax error elements caused by table markup.
 */

import { renderMath, finishRenderMath } from 'obsidian';
import { MATH_BR_DETECT_REGEX, hasMathBrTag } from 'utils/parse';
import { logDebug } from './logger';

export interface SanitizedMathResult {
  /** Clean LaTeX string suitable for MathJax 4 rendering */
  cleanLatex: string;
  /** Whether the string had illegal HTML tags or misplaced labels */
  wasModified: boolean;
  /** Extracted label ID if present (e.g., "eq-4a8b2c0d") */
  labelId: string | null;
}

const BR_GLOBAL_SOURCE = MATH_BR_DETECT_REGEX.source;
const LABEL_REGEX = /\\label\{([^{}]+)\}/;

/**
 * Sanitizes LaTeX code extracted from table cells for safe MathJax 4 rendering.
 */
export function sanitizeTableMath(rawMath: string): SanitizedMathResult {
  if (!rawMath) {
    return { cleanLatex: '', wasModified: false, labelId: null };
  }

  let text = rawMath.trim();
  const original = text;

  // 1. Extract label if present
  const initialLabelMatch = text.match(LABEL_REGEX);
  const labelId = initialLabelMatch ? initialLabelMatch[1].trim() : null;

  // 2. Check if math uses an environment like \begin{align}, \begin{aligned}, etc.
  const hasBeginEnv = /\\begin\{([a-zA-Z*]+)\}/.test(text);

  if (hasBeginEnv) {
    text = text.replace(new RegExp(`^(\\s*(?:${BR_GLOBAL_SOURCE})\\s*)+`, 'gi'), '');
    text = text.replace(
      new RegExp(`(\\\\begin\\{[a-zA-Z*]+\\})\\s*(?:${BR_GLOBAL_SOURCE})+`, 'gi'),
      '$1 '
    );
    text = text.replace(
      new RegExp(`(?:${BR_GLOBAL_SOURCE})+\\s*(\\\\end\\{[a-zA-Z*]+\\})`, 'gi'),
      ' $1'
    );
    text = text.replace(new RegExp(`(\\\\\\\\)\\s*(?:${BR_GLOBAL_SOURCE})+`, 'gi'), '$1\n');
    text = text.replace(new RegExp(BR_GLOBAL_SOURCE, 'gi'), ' ');

    // Re-match ALL \label{...} AFTER <br> stripping so indices are never stale,
    // and relocate every label appearing after the outermost \end{...} inside it.
    const allEndMatches = Array.from(text.matchAll(/\\end\{([a-zA-Z*]+)\}/g));
    const endMatch = allEndMatches[allEndMatches.length - 1];
    if (endMatch && endMatch.index !== undefined) {
      const trailingLabels = Array.from(text.matchAll(/\\label\{[^{}]+\}/g)).filter(
        m => m.index !== undefined && m.index > (endMatch.index ?? 0)
      );
      if (trailingLabels.length > 0) {
        const labelStrs = trailingLabels.map(m => m[0]);
        for (const labelStr of labelStrs) {
          text = text.replace(labelStr, '');
        }
        const endPos = text.lastIndexOf(endMatch[0]);
        if (endPos !== -1) {
          text = `${text.substring(0, endPos).trimEnd()} ${labelStrs.join(' ')} ${text.substring(endPos)}`;
        }
      }
    }
  } else {
    text = text.replace(new RegExp(`^(\\s*(?:${BR_GLOBAL_SOURCE})\\s*)+`, 'gi'), '');
    text = text.replace(new RegExp(`(\\s*(?:${BR_GLOBAL_SOURCE})\\s*)+$`, 'gi'), '');
    text = text.replace(new RegExp(BR_GLOBAL_SOURCE, 'gi'), ' ');
  }

  text = text.replace(/[ \t]{2,}/g, ' ').trim();

  return {
    cleanLatex: text,
    wasModified: text !== original,
    labelId
  };
}

interface MathJaxJaxInput {
  parseOptions?: {
    options?: { ignoreDuplicateLabels?: boolean };
    tags?: {
      reset?: () => void;
      allLabels?: Record<string, unknown>;
      labels?: Record<string, unknown>;
      allIds?: Record<string, unknown>;
    };
  };
  options?: { ignoreDuplicateLabels?: boolean };
}

interface GlobalMathJax {
  texReset?: () => void;
  config?: { tex?: { ignoreDuplicateLabels?: boolean } };
  startup?: {
    ['document']?: {
      inputJax?: MathJaxJaxInput[];
    };
  };
}

/**
 * Resets MathJax 4 internal label registry and configures it to ignore duplicate labels.
 * Accepts an optional target `Window` for multi-window popout safety.
 */
export function resetMathJaxLabels(targetWin?: Window | null): void {
  const win = targetWin ?? (typeof window !== 'undefined' ? window : null);
  if (!win) return;

  const mj = (win as unknown as { MathJax?: GlobalMathJax }).MathJax;
  if (!mj) return;

  try {
    if (mj.config?.tex) {
      mj.config.tex.ignoreDuplicateLabels = true;
    }
  } catch {
    // Ignore fallback
  }

  try {
    if (typeof mj.texReset === 'function') {
      mj.texReset();
    }
  } catch {
    // Ignore fallback
  }

  try {
    const inputJax = mj.startup?.document?.inputJax;
    if (Array.isArray(inputJax)) {
      for (const jax of inputJax) {
        if (jax.parseOptions?.options) {
          jax.parseOptions.options.ignoreDuplicateLabels = true;
        }
        if (jax.parseOptions?.tags) {
          if (typeof jax.parseOptions.tags.reset === 'function') {
            jax.parseOptions.tags.reset();
          }
          jax.parseOptions.tags.allLabels = {};
          jax.parseOptions.tags.labels = {};
          jax.parseOptions.tags.allIds = {};
        }
        if (jax.options) {
          jax.options.ignoreDuplicateLabels = true;
        }
      }
    }
  } catch {
    // Ignore fallback
  }
}

/**
 * Detects and re-renders MathJax error boxes (<mjx-merror>) that failed due to `<br>`
 * or invalid label placement inside tables.
 */
export function fixTableMerrors(container: HTMLElement): void {
  if (!container) return;

  const merrors = container.querySelectorAll<HTMLElement>(
    'mjx-merror, [data-mjx-error], .mjx-error'
  );
  if (merrors.length === 0) return;

  const win = container.ownerDocument.defaultView;

  for (const merror of Array.from(merrors)) {
    if (
      merror.getAttribute('data-obsitex-cleaned') === 'true' ||
      merror.closest('[data-obsitex-cleaned="true"]')
    ) {
      continue;
    }

    const rawLatex = merror.textContent || '';
    if (!rawLatex.trim()) continue;

    const sanitized = sanitizeTableMath(rawLatex);
    if (!sanitized.cleanLatex || !sanitized.wasModified) {
      merror.setAttribute('data-obsitex-cleaned', 'true');
      continue;
    }

    const mjxContainer = merror.closest<HTMLElement>('mjx-container');
    const targetParent = mjxContainer?.parentElement || merror.parentElement;
    if (!targetParent) continue;
    const isDisplay =
      mjxContainer?.getAttribute('display') === 'true' ||
      Boolean(merror.closest('.math-block, mjx-container[display="true"]'));

    try {
      resetMathJaxLabels(win);
      const newMathEl = renderMath(sanitized.cleanLatex, isDisplay);
      newMathEl.setAttribute('data-obsitex-cleaned', 'true');

      if (mjxContainer) {
        mjxContainer.replaceWith(newMathEl);
      } else {
        merror.replaceWith(newMathEl);
      }

      if (sanitized.labelId) {
        const cell = targetParent.closest<HTMLElement>('td, th');
        if (cell && !cell.id) {
          cell.id = sanitized.labelId;
        }
      }

      void finishRenderMath();
      logDebug(
        'MathTableSanitizer',
        `Successfully recovered equation "${sanitized.labelId || 'table-math'}"`
      );
    } catch (e) {
      logDebug('MathTableSanitizer', 'Failed to re-render sanitized math:', e);
    }
  }
}

/**
 * Detects and cleanly re-renders MathJax containers inside tables whose LaTeX source
 * contains `<br>` or `&lt;br&gt;`.
 */
export function fixTableMathWithBr(container: HTMLElement): void {
  if (!container) return;

  const mathContainers = container.querySelectorAll<HTMLElement>('mjx-container, .math');
  const win = container.ownerDocument.defaultView;

  for (const el of Array.from(mathContainers)) {
    if (
      el.getAttribute('data-obsitex-cleaned') === 'true' ||
      el.closest('[data-obsitex-cleaned="true"]')
    ) {
      continue;
    }

    const mathNode =
      el.tagName.toLowerCase() === 'mjx-container' ? el.querySelector('mjx-math') : el;
    const rawLatex =
      mathNode?.getAttribute('data-latex') ||
      el.getAttribute('data-math') ||
      el.getAttribute('data-latex') ||
      '';

    if (hasMathBrTag(rawLatex)) {
      const sanitized = sanitizeTableMath(rawLatex);
      if (sanitized.wasModified && sanitized.cleanLatex) {
        const targetToReplace = el.closest<HTMLElement>('mjx-container') || el;
        const targetParent = targetToReplace.parentElement;
        if (!targetParent) continue;
        const isDisplay =
          targetToReplace.getAttribute('display') === 'true' ||
          targetToReplace.classList.contains('math-block') ||
          Boolean(targetToReplace.closest('.math-block, mjx-container[display="true"]'));

        try {
          resetMathJaxLabels(win);
          const newMathEl = renderMath(sanitized.cleanLatex, isDisplay);
          newMathEl.setAttribute('data-obsitex-cleaned', 'true');
          targetToReplace.replaceWith(newMathEl);

          if (sanitized.labelId) {
            const cell = targetParent.closest<HTMLElement>('td, th');
            if (cell && !cell.id) {
              cell.id = sanitized.labelId;
            }
          }
          void finishRenderMath();
          logDebug(
            'MathTableSanitizer',
            `Successfully re-rendered contaminated table equation "${sanitized.labelId || 'table-math'}"`
          );
        } catch (e) {
          logDebug('MathTableSanitizer', 'Failed to re-render sanitized math with <br>:', e);
        }
      }
    }
  }
}

/**
 * Prunes raw `< b r >` glyph sequences produced by MathJax 3 or MathJax 4 when
 * Obsidian's table parser injects HTML `<br>` inside math cells without `data-latex`.
 * Must only be invoked on table elements (`td`, `th`, `table`), never prose math.
 */
export function pruneMathBrGlyphs(container: HTMLElement): void {
  if (!container) return;

  const mathContainers = container.querySelectorAll<HTMLElement>('mjx-container, .math');
  for (const mathEl of Array.from(mathContainers)) {
    if (
      mathEl.getAttribute('data-obsitex-cleaned') === 'true' ||
      mathEl.closest('[data-obsitex-cleaned="true"]')
    ) {
      continue;
    }

    const targets = mathEl.querySelectorAll<HTMLElement>('mjx-math, mjx-mrow');
    const parents = targets.length > 0 ? Array.from(targets) : [mathEl];
    if (!parents.includes(mathEl)) {
      parents.push(mathEl);
    }

    for (const parent of parents) {
      const children = Array.from(parent.children);
      const toRemove: Element[] = [];

      for (let i = 0; i <= children.length - 4; i++) {
        const c0 = children[i];
        const c1 = children[i + 1];
        const c2 = children[i + 2];
        const c3 = children[i + 3];

        const isLt =
          (c0.tagName.toLowerCase() === 'mjx-mo' && c0.textContent?.trim() === '<') ||
          Boolean(c0.querySelector('mjx-c[c="3C"]'));
        const isB =
          (c1.tagName.toLowerCase() === 'mjx-mi' && c1.textContent?.trim() === 'b') ||
          Boolean(c1.querySelector('.mjx-c1D44F'));
        const isR =
          (c2.tagName.toLowerCase() === 'mjx-mi' && c2.textContent?.trim() === 'r') ||
          Boolean(c2.querySelector('.mjx-c1D45F'));
        const isGt =
          (c3.tagName.toLowerCase() === 'mjx-mo' && c3.textContent?.trim() === '>') ||
          Boolean(c3.querySelector('mjx-c[c="3E"]'));

        if (isLt && isB && isR && isGt) {
          toRemove.push(c0, c1, c2, c3);
          i += 3;
        }
      }

      for (const node of toRemove) {
        node.remove();
      }
    }
  }
}

/**
 * Comprehensive fixer for table math elements.
 * Scoped strictly to table containers so non-table expressions like `$a < br > c$`
 * are never touched.
 */
export function fixMathInTableElement(container: HTMLElement): void {
  if (!container) return;
  fixTableMerrors(container);
  fixTableMathWithBr(container);
  pruneMathBrGlyphs(container);
}
