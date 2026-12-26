import { App, MarkdownView, Plugin } from 'obsidian';
import { EditorSelection, Text } from '@codemirror/state';
import { getCalloutPrefix, stripCalloutPrefix } from './parse';

/**
 * Check if any range in a CodeMirror EditorSelection overlaps [rangeFrom, rangeTo].
 */
export function selectionAndRangeOverlap(
  selection: EditorSelection,
  rangeFrom: number,
  rangeTo: number
): boolean {
  for (const range of selection.ranges) {
    if (range.from <= rangeTo && range.to >= rangeFrom) {
      return true;
    }
  }
  return false;
}

export interface RowBlockRange {
  from: number;
  to: number;
  startLine: number;
  endLine: number;
}

/**
 * Single Source of Truth fence-aware scanner for `;;;row ... ;;;` layout blocks.
 * Supports optional column specs (`;;;row 50% | 50%`) and ignores fenced code blocks.
 */
export function findRowBlockRanges(text: string): RowBlockRange[] {
  const ranges: RowBlockRange[] = [];
  const rawLines = text.split(/\r?\n/);
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];

  let offset = 0;
  for (let i = 0; i < rawLines.length; i++) {
    lineStarts.push(offset);
    const len = rawLines[i].length;
    lineEnds.push(offset + len);
    // Advance past \r\n or \n
    const nlLen = text[offset + len] === '\r' && text[offset + len + 1] === '\n' ? 2 : 1;
    offset += len + nlLen;
  }

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inRow = false;
  let rowStartLine = -1;

  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!inRow) {
      if (!inFence) {
        const openFence = trimmed.match(/^(`{3,}|~{3,})/);
        if (openFence) {
          inFence = true;
          fenceChar = openFence[1][0];
          fenceLen = openFence[1].length;
          continue;
        }
        if (/^;;;row(?:\s|$)/.test(trimmed)) {
          inRow = true;
          rowStartLine = i;
        }
      } else {
        const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}[ \\t]*$`);
        if (closeRe.test(trimmed)) {
          inFence = false;
          fenceChar = '';
          fenceLen = 0;
        }
      }
    } else if (trimmed === ';;;') {
      ranges.push({
        from: lineStarts[rowStartLine],
        to: lineEnds[i],
        startLine: rowStartLine,
        endLine: i
      });
      inRow = false;
      rowStartLine = -1;
    }
  }

  return ranges;
}

/**
 * Resolves the vault file path owning a DOM element by checking mounted MarkdownView leaves.
 */
export function resolveDomSourcePath(node: HTMLElement, app: App): string {
  const leaves = app.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    if (leaf.view.containerEl?.contains(node)) {
      const path = (leaf.view as MarkdownView).file?.path;
      if (path) return path;
    }
  }
  return app.workspace?.getActiveViewOfType?.(MarkdownView)?.file?.path ?? '';
}

export interface TikzBlockRange {
  source: string;
  /** Character offset where the inner TikZ code starts (right after opening fence newline). */
  from: number;
  /** Character offset where the inner TikZ code ends (right before closing fence line). */
  to: number;
  isEmpty: boolean;
  /** Leading callout/blockquote prefix (e.g. `"> "`), empty string for top-level blocks. */
  calloutPrefix: string;
}

/**
 * Finds the fenced ```tikz ... ``` block enclosing `pos` in a CM6 document.
 * Handles callout prefixes (`> ```tikz`) and empty blocks without producing invalid `from > to` ranges.
 */
export function findTikzBlockAtPos(doc: Text, pos: number): TikzBlockRange | null {
  try {
    const clampedPos = Math.max(0, Math.min(pos, doc.length));
    const curLine = doc.lineAt(clampedPos).number;

    let blockStartLine = -1;
    let blockEndLine = -1;

    for (let l = curLine; l >= 1; l--) {
      const stripped = stripCalloutPrefix(doc.line(l).text).trim();
      if (/^`{3,}\s*tikz\b/.test(stripped)) {
        blockStartLine = l;
        break;
      }
      if (/^`{3,}$/.test(stripped) && l < curLine) {
        return null;
      }
    }

    if (blockStartLine === -1) return null;

    for (let l = curLine; l <= doc.lines; l++) {
      const stripped = stripCalloutPrefix(doc.line(l).text).trim();
      if (/^`{3,}$/.test(stripped) && l > blockStartLine) {
        blockEndLine = l;
        break;
      }
      if (/^`{3,}\s*tikz\b/.test(stripped) && l > curLine) {
        return null;
      }
    }

    if (blockEndLine === -1 || blockEndLine <= blockStartLine) return null;

    const calloutPrefix = getCalloutPrefix(doc.line(blockStartLine).text);
    const isEmpty = blockEndLine === blockStartLine + 1;
    if (isEmpty) {
      const insertPos = doc.line(blockEndLine).from;
      return {
        source: '',
        from: insertPos,
        to: insertPos,
        isEmpty: true,
        calloutPrefix
      };
    }

    const lines: string[] = [];
    for (let l = blockStartLine + 1; l < blockEndLine; l++) {
      const rawLine = doc.line(l).text;
      lines.push(calloutPrefix ? stripCalloutPrefix(rawLine) : rawLine);
    }

    const from = doc.line(blockStartLine + 1).from;
    const to = doc.line(blockEndLine - 1).to;

    return {
      source: lines.join('\n'),
      from,
      to,
      isEmpty: false,
      calloutPrefix
    };
  } catch {
    return null;
  }
}

/**
 * Returns all open Obsidian workspace windows (main window + popout windows).
 */
export function getAllWorkspaceWindows(app: App): Window[] {
  const windows: Window[] = [];
  if (typeof window !== 'undefined') {
    windows.push(window);
  }

  if (!app?.workspace) {
    return windows;
  }

  const workspace = app.workspace as unknown as {
    floatingSplit?: {
      children?: {
        win?: Window;
        view?: {
          containerEl?: {
            win?: Window;
          };
        };
      }[];
    };
  };

  const children = workspace?.floatingSplit?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const win = child.win ?? child.view?.containerEl?.win;
      if (win && !windows.includes(win)) {
        windows.push(win);
      }
    }
  }

  return windows;
}

/**
 * Runs `onWindow` for every currently open workspace window and every future popout window.
 * Returns a cleanup callback suitable for `plugin.register(...)`.
 */
export function registerWindowTracker(
  plugin: Plugin,
  onWindow: (win: Window) => void | (() => void)
): () => void {
  const cleanups = new Map<Window, () => void>();

  const attach = (win: Window) => {
    if (cleanups.has(win)) return;
    const cleanup = onWindow(win);
    if (typeof cleanup === 'function') {
      cleanups.set(win, cleanup);
    }
  };

  for (const win of getAllWorkspaceWindows(plugin.app)) {
    attach(win);
  }

  const openRef = plugin.app.workspace.on('window-open', (_workspaceWin, win) => {
    attach(win);
  });
  const closeRef = plugin.app.workspace.on('window-close', (_workspaceWin, win) => {
    const cleanup = cleanups.get(win);
    if (cleanup) {
      cleanup();
      cleanups.delete(win);
    }
  });

  plugin.registerEvent(openRef);
  plugin.registerEvent(closeRef);

  return () => {
    plugin.app.workspace.offref(openRef);
    plugin.app.workspace.offref(closeRef);
    for (const cleanup of cleanups.values()) {
      cleanup();
    }
    cleanups.clear();
  };
}
