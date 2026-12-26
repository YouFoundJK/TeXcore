import { MarkdownView, normalizePath } from 'obsidian';
import { showNotice } from 'utils/obsidian';
import type LatexReferencer from '../../main';

/** Matches Zotero deep links without swallowing trailing `)`, `>`, `]`, or `"`. */
export const ZOTERO_URL_RE = /zotero:\/\/[^\s)<>\]"]+/g;
const ZOTERO_URL_TEST_RE = /zotero:\/\/[^\s)<>\]"]+/;

function extractZoteroUrls(text: string): string[] {
  const matches = text.match(ZOTERO_URL_RE);
  return matches ? matches : [];
}

/**
 * Pure helper: locates bounded duplicate Zotero annotation line ranges.
 *
 * - Uses EXACT Zotero URL token matching (so `?page=1` never collides with `?page=12`).
 * - Stops immediately once `</mark>` has closed AND a `zotero://` link has been seen
 *   so user commentary, bullets, prose, and equations below an annotation are NEVER deleted.
 * - Includes an immediately preceding callout header (`> [!type]`) ONLY when deleting
 *   this annotation would leave an empty orphaned callout.
 */
export function findDuplicateZoteroLineRanges(
  lines: string[],
  existingUrls: ReadonlySet<string>
): { startLine: number; endLine: number }[] {
  const rangesToDelete: { startLine: number; endLine: number }[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.includes('<mark class=')) {
      i++;
      continue;
    }

    let startLine = i;
    let endLine = i;
    const startsWithQuote = /^\s*>/.test(line);
    let hasMarkClose = line.includes('</mark>');
    let hasZoteroUrl = ZOTERO_URL_TEST_RE.test(line);

    // Only advance past startLine while the highlight or its citation URL is still open.
    while ((!hasMarkClose || !hasZoteroUrl) && endLine + 1 < lines.length) {
      const nextLine = lines[endLine + 1];
      const nextStripped = nextLine.replace(/^\s*(?:>\s?)+/, '').trim();
      if (
        nextLine.includes('<mark class=') ||
        /^#{1,6}\s/.test(nextStripped) ||
        nextStripped.startsWith('$$') ||
        nextStripped.startsWith('```') ||
        nextStripped.startsWith('~~~')
      ) {
        break;
      }
      if (startsWithQuote && !/^\s*>/.test(nextLine)) {
        break;
      }
      if (nextStripped === '') {
        // Inside a blockquote, allow a single bare `>` separator line ONLY if the next line
        // continues the blockquote and closes </mark> or contains the citation URL.
        if (startsWithQuote && endLine + 2 < lines.length) {
          const afterNext = lines[endLine + 2];
          if (
            /^\s*>/.test(afterNext) &&
            (afterNext.includes('</mark>') || ZOTERO_URL_TEST_RE.test(afterNext))
          ) {
            endLine++;
            continue;
          }
        }
        break;
      }
      if (!startsWithQuote && /^[-*]\s/.test(nextStripped) && !ZOTERO_URL_TEST_RE.test(nextLine)) {
        break;
      }

      endLine++;
      if (nextLine.includes('</mark>')) hasMarkClose = true;
      if (ZOTERO_URL_TEST_RE.test(nextLine)) hasZoteroUrl = true;
    }

    const blockText = lines.slice(startLine, endLine + 1).join('\n');
    const blockUrls = extractZoteroUrls(blockText);
    const isDuplicate = blockUrls.some(url => existingUrls.has(url));

    if (isDuplicate) {
      // Remove orphaned callout header immediately above if nothing remains inside the callout.
      if (
        startLine > 0 &&
        /^\s*>\s*\[![^\]]+\]/.test(lines[startLine - 1]) &&
        (endLine + 1 >= lines.length || !/^\s*>/.test(lines[endLine + 1]))
      ) {
        startLine = startLine - 1;
      }
      rangesToDelete.push({ startLine, endLine });
    }
    i = endLine + 1;
  }

  return rangesToDelete;
}

/**
 * Pure helper used by tests and dry-run tooling to deduplicate Zotero annotations.
 */
export function deduplicateZoteroNoteContent(
  content: string,
  existingUrls: ReadonlySet<string>
): { cleaned: string; removedCount: number } {
  const lineEnding = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const ranges = findDuplicateZoteroLineRanges(lines, existingUrls);
  if (ranges.length === 0) {
    return { cleaned: content, removedCount: 0 };
  }
  const resultLines = [...lines];
  for (let r = ranges.length - 1; r >= 0; r--) {
    const { startLine, endLine } = ranges[r];
    resultLines.splice(startLine, endLine - startLine + 1);
  }
  return { cleaned: resultLines.join(lineEnding), removedCount: ranges.length };
}

/**
 * Removes duplicate Zotero annotation entries from the active note.
 */
export const processZoteroCleanup = async (plugin: LatexReferencer, activeView: MarkdownView) => {
  const activeFile = activeView.file;
  if (!activeFile) {
    showNotice('No active file to process.');
    return;
  }

  const dirsSetting = plugin.settings.zoteroCleanDirectories;
  if (!dirsSetting || dirsSetting.trim().length === 0) {
    showNotice('No Zotero cleanup directories configured in settings.');
    return;
  }

  const directories = dirsSetting
    .split(',')
    .map(d => normalizePath(d.trim()))
    .filter(d => d.length > 0 && d !== '/');

  if (directories.length === 0) {
    showNotice('No valid Zotero cleanup directories configured.');
    return;
  }

  const app = plugin.app;
  const initialContent = activeView.editor.getValue();
  const activeUrls = new Set(extractZoteroUrls(initialContent));

  if (activeUrls.size === 0) {
    showNotice('No Zotero URLs found in the active note.');
    return;
  }

  const otherFiles = app.vault.getMarkdownFiles().filter(file => {
    if (file.path === activeFile.path) return false;
    return directories.some(dir => file.path === dir || file.path.startsWith(`${dir}/`));
  });

  if (otherFiles.length === 0) {
    showNotice('No other Markdown files found in the specified directories.');
    return;
  }

  const existingUrls = new Set<string>();
  const notice = showNotice('Scanning directories for duplicate Zotero annotations...', 0);

  try {
    for (const file of otherFiles) {
      const text = await app.vault.cachedRead(file);
      for (const url of extractZoteroUrls(text)) {
        if (activeUrls.has(url)) {
          existingUrls.add(url);
        }
      }
      if (existingUrls.size === activeUrls.size) break;
    }
  } finally {
    notice.hide();
  }

  if (existingUrls.size === 0) {
    showNotice('No duplicate Zotero annotations found.');
    return;
  }

  // Re-read LIVE editor content after async vault scan so concurrent edits are never lost.
  const editor = activeView.editor;
  const liveContent = editor.getValue();
  const lineCount = editor.lineCount();
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i++) {
    lines.push(editor.getLine(i));
  }

  const rangesToDelete = findDuplicateZoteroLineRanges(lines, existingUrls);

  if (rangesToDelete.length === 0 || liveContent.length === 0) {
    showNotice('No changes made.');
    return;
  }

  // Apply targeted descending edits to preserve cursor, undo history, and CRLF line endings.
  for (let r = rangesToDelete.length - 1; r >= 0; r--) {
    const { startLine, endLine } = rangesToDelete[r];
    if (endLine + 1 < editor.lineCount()) {
      editor.replaceRange('', { line: startLine, ch: 0 }, { line: endLine + 1, ch: 0 });
    } else if (startLine > 0) {
      const prevLen = editor.getLine(startLine - 1).length;
      editor.replaceRange(
        '',
        { line: startLine - 1, ch: prevLen },
        { line: endLine, ch: editor.getLine(endLine).length }
      );
    } else {
      editor.replaceRange(
        '',
        { line: 0, ch: 0 },
        { line: endLine, ch: editor.getLine(endLine).length }
      );
    }
  }

  showNotice(`Removed ${rangesToDelete.length} duplicate Zotero annotation(s).`);
};
