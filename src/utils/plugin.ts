import LatexReferencer from '../main';
import { Editor, TFile, CachedMetadata } from 'obsidian';
import { getIO } from './file-io';
import { getCalloutPrefix, isStructuralCalloutLine } from './parse';
import { EquationBlock } from 'types';
import { generateEqId, showNotice } from './obsidian';
import { parseObsitexConfig } from './obsitex';

export function insertDisplayMath(editor: Editor) {
  const cursorPos = editor.getCursor();
  editor.replaceRange('$$\n\n$$', cursorPos);
  cursorPos.line += 1;
  editor.setCursor(cursorPos);
}

export async function insertBlockIdIfNotExist(
  plugin: LatexReferencer,
  targetFile: TFile,
  _cache: CachedMetadata | null | undefined,
  block: EquationBlock
): Promise<{ id: string; lineAdded: number; charDelta: number } | undefined> {
  // If the block already has an ID (from a previous reference), do nothing and return the existing ID.
  if (block.$blockId) {
    return { id: block.$blockId, lineAdded: 0, charDelta: 0 };
  }

  const io = getIO(plugin, targetFile);
  const fullContent = await io.read();

  let blockOffset = block.$pos?.start?.offset ?? 0;
  if (!blockOffset && block.$pos?.start?.line > 0) {
    const lines = fullContent.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(block.$pos.start.line, lines.length); i++) {
      offset += lines[i].length + 1;
    }
    blockOffset = offset;
  }

  const obsitexConfig = parseObsitexConfig(fullContent, blockOffset);

  // Generate a new ID in the format "eq-[prefix]-..."
  const id = generateEqId(obsitexConfig.eqPrefix);

  // Get the full text of the math block from the file, e.g., "$$\n\\sin(x)\n$$"
  const originalText = await io.getRange(block.$pos);

  // Detect callout prefix from the full opening line (since block.$pos.start starts at $$ after '> ')
  const openingLine = await io.getLine(block.$pos.start.line);
  const prefix = getCalloutPrefix(openingLine);

  // Guard against stale/invalid range that does not start with $$
  const strippedStart = originalText.startsWith(prefix)
    ? originalText.slice(prefix.length)
    : originalText;
  if (!strippedStart.trimStart().startsWith('$$')) {
    showNotice(`${plugin.manifest.name}: Equation block range is out of sync; please retry.`);
    return;
  }

  // Find the position to insert the ID comment. This should be just before the closing '$$'.
  const insertOffsetInBlock = originalText.lastIndexOf('$$');
  if (insertOffsetInBlock <= 0) {
    // This should not be reached if the block is a valid math block.
    showNotice(`${plugin.manifest.name}: Could not find closing $$ in the math block.`);
    return;
  }

  // Determine where to slice the string to remove any "dirty" existing closing prefix
  // (e.g. if the user wrote "\n > $$", we want to replace the " > " part if we are overriding it)
  let startSlice = insertOffsetInBlock;

  if (prefix) {
    const lastNewline = originalText.lastIndexOf('\n', insertOffsetInBlock - 1);
    const currentClosingPrefix =
      lastNewline === -1
        ? originalText.slice(0, insertOffsetInBlock)
        : originalText.slice(lastNewline + 1, insertOffsetInBlock);

    // If the current closing prefix looks like a block quote line, consume it
    // so we can insert our own clean prefixed version.
    if (currentClosingPrefix.trim() !== '' && isStructuralCalloutLine(currentClosingPrefix)) {
      startSlice = lastNewline === -1 ? 0 : lastNewline + 1;
    }
  }

  // Single-line table row protection: never inject literal newlines inside Markdown/HTML table rows.
  const isSingleLine = block.$pos.start.line === block.$pos.end.line;
  const isInTableRow =
    isSingleLine &&
    (openingLine.trimStart().startsWith('|') ||
      /<t[dh]\b/i.test(openingLine) ||
      openingLine.includes('|'));

  let newText: string;
  if (isInTableRow) {
    const beforeClose = originalText.slice(0, insertOffsetInBlock).trimEnd();
    const suffix = originalText.slice(insertOffsetInBlock + 2);
    newText = `${beforeClose} \\label{${id}} $$${suffix}`;
  } else {
    // Prepare New Content
    const preText = originalText.slice(0, startSlice);
    // Ensure we start with a newline if we are appending to content
    const needsNewline = preText.length > 0 && !preText.endsWith('\n');

    // Construct the parts
    const idComment = `${prefix}% id: ${id}\n`;
    const closingTag = `${prefix}$$`;

    // originalText.slice(insertOffsetInBlock + 2) preserves anything after the $$ (like newlines)
    const suffix = originalText.slice(insertOffsetInBlock + 2);

    newText = preText + (needsNewline ? '\n' : '') + idComment + closingTag + suffix;
  }

  // Use the File IO interface to replace the old block content with the new content.
  await io.setRange(block.$pos, newText, originalText);

  const oldLines = (originalText.match(/\n/g) || []).length;
  const newLinesCount = (newText.match(/\n/g) || []).length;
  const lineAdded = Math.max(0, newLinesCount - oldLines);
  const charDelta = newText.length - originalText.length;

  return { id, lineAdded, charDelta };
}
