import { CachedMetadata, TFile, MarkdownView } from 'obsidian';
import { CONVERTER } from '../../utils/format';
import { parsePositionalObsitexConfigs } from '../../utils/obsitex';
import {
  computeLineStarts,
  extractEquationId,
  findDisplayMathBlocks,
  isEscapedAt,
  MathBlockRange,
  resolveEquationSubpath,
  stripCodeForLinkScan
} from '../../utils/parse';
import { EquationBlock } from '../../types';
import type LatexReferencer from '../../main';
import { getLiveOrCachedFileText } from '../vault-cache';
import { ActiveNoteEquationProvider } from './provider-equation';
import { resolveSupplementEntry } from './supplement-resolver';

interface ReferenceInfo {
  totalCount: number;
  subIndices: Set<number>;
}

interface ReferencingSource {
  sourceFile: TFile | null;
  sourcePath: string;
  text: string;
}

export interface NoteEquationsResult {
  byId: Map<string, EquationBlock>;
  ordered: EquationBlock[];
}

interface CacheEntry {
  content: string;
  extraKey: string;
  settingsKey: string;
  result: NoteEquationsResult;
}

const WIKILINK_EQ_RE = /\[\[([^\]|#\n]*?)#\^(eq-[\w.-]+)(?:\|[^\]\n]*)?\]\]/g;
const equationCache = new Map<string, CacheEntry>();
const injectedBlockKeys = new WeakMap<CachedMetadata, Set<string>>();

export function clearEquationCache(filePath?: string): void {
  if (filePath) {
    equationCache.delete(filePath);
  } else {
    equationCache.clear();
  }
}

function linkPathTargetsFile(
  plugin: LatexReferencer,
  rawLinkPath: string,
  sourcePath: string,
  targetFile: TFile
): boolean {
  const linkPath = rawLinkPath.trim();
  if (!linkPath) return false;
  if (linkPath === targetFile.path) return true;
  if (linkPath.replace(/\.md$/i, '') === targetFile.basename) return true;
  const dest = plugin.app.metadataCache?.getFirstLinkpathDest?.(linkPath, sourcePath);
  return Boolean(dest && dest.path === targetFile.path);
}

function collectDefinedEqIds(text: string): Set<string> {
  const ids = new Set<string>();
  const blocks = findDisplayMathBlocks(text);
  for (const range of blocks) {
    const blockText = text.slice(range.from, range.to);
    const trailing = text.slice(range.to, Math.min(text.length, range.to + 120));
    const eqId = extractEquationId(blockText, trailing);
    if (eqId) ids.add(eqId);
  }
  return ids;
}

function getReferencingSources(plugin: LatexReferencer, file: TFile): ReferencingSource[] {
  const sources: ReferencingSource[] = [];
  const app = plugin.app;
  const checkedPaths = new Set<string>([file.path]);

  // 1. Live unsaved text from all other open MarkdownView leaves.
  const leaves = app.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    const view = leaf.view;
    if (
      view instanceof MarkdownView &&
      view.file &&
      !checkedPaths.has(view.file.path) &&
      typeof view.getViewData === 'function'
    ) {
      checkedPaths.add(view.file.path);
      sources.push({
        sourceFile: view.file,
        sourcePath: view.file.path,
        text: view.getViewData()
      });
    }
  }

  // Fallback for mocked tests that only stub getActiveViewOfType.
  if (leaves.length === 0 && typeof app.workspace?.getActiveViewOfType === 'function') {
    const activeView = app.workspace.getActiveViewOfType(MarkdownView);
    if (
      activeView?.file &&
      !checkedPaths.has(activeView.file.path) &&
      typeof activeView.getViewData === 'function'
    ) {
      checkedPaths.add(activeView.file.path);
      sources.push({
        sourceFile: activeView.file,
        sourcePath: activeView.file.path,
        text: activeView.getViewData()
      });
    }
  }

  // 2. metadataCache.resolvedLinks entries referencing `file`.
  const resolvedLinks = app.metadataCache?.resolvedLinks || {};
  for (const [sourcePath, links] of Object.entries(resolvedLinks)) {
    if (checkedPaths.has(sourcePath)) continue;
    if (links[file.path] || links[file.basename]) {
      checkedPaths.add(sourcePath);
      const srcFile =
        typeof app.vault?.getFileByPath === 'function' ? app.vault.getFileByPath(sourcePath) : null;
      if (srcFile) {
        const srcContent = getLiveOrCachedFileText(plugin, srcFile);
        if (srcContent !== null) {
          sources.push({ sourceFile: srcFile, sourcePath, text: srcContent });
        }
      }
    }
  }

  // 3. Cached files that configure `file` as a supplement inside ```obsitex```
  // (Obsidian ignores wikilinks inside code blocks, so resolvedLinks misses them).
  if (plugin.vaultCache) {
    for (const [sourcePath, srcContent] of plugin.vaultCache.getCachedEntries()) {
      if (checkedPaths.has(sourcePath)) continue;
      if (srcContent.includes('supplements') && srcContent.includes(file.basename)) {
        checkedPaths.add(sourcePath);
        const srcFile =
          typeof app.vault?.getFileByPath === 'function'
            ? app.vault.getFileByPath(sourcePath)
            : null;
        if (srcFile) {
          sources.push({ sourceFile: srcFile, sourcePath, text: srcContent });
        }
      }
    }
  }

  return sources;
}

function syncSyntheticBlocksToCache(
  plugin: LatexReferencer,
  file: TFile,
  byId: Map<string, EquationBlock>
): void {
  const cache = plugin.app.metadataCache?.getFileCache?.(file);
  if (!cache) return;

  cache.blocks = cache.blocks || {};
  const prevKeys = injectedBlockKeys.get(cache);
  const nextKeys = new Set<string>();

  for (const [blockId, eq] of byId) {
    if (eq.$pos) {
      cache.blocks[blockId] = {
        id: blockId,
        position: eq.$pos
      };
      nextKeys.add(blockId);

      if (eq.$subIndices) {
        for (const subIdx of eq.$subIndices) {
          const subBlockId = `${blockId}-${subIdx}`;
          cache.blocks[subBlockId] = {
            id: subBlockId,
            position: eq.$pos
          };
          nextKeys.add(subBlockId);
        }
      }
    }
  }

  if (prevKeys) {
    for (const oldKey of prevKeys) {
      if (!nextKeys.has(oldKey)) {
        delete cache.blocks[oldKey];
      }
    }
  }
  injectedBlockKeys.set(cache, nextKeys);
}

/**
 * Pure, non-destructive equation indexing & dynamic numbering for a note.
 *
 * Returns both:
 * - `byId`: map keyed by `$blockId` for link/reference lookups
 * - `ordered`: ALL equations in document order (including unlabelled `$$...$$` blocks)
 */
export function processNoteEquationsDetailed(
  plugin: LatexReferencer,
  file: TFile,
  content: string,
  referencerContent?: string,
  precomputedBlocks?: readonly MathBlockRange[]
): NoteEquationsResult {
  const settings = plugin.settings;
  const settingsKey = `${settings.eqNumberPrefix}_${settings.eqNumberSuffix}_${settings.eqNumberInit}_${settings.eqNumberStyle}_${settings.numberOnlyReferencedEquations}_${settings.eqRefPrefix}_${settings.eqRefSuffix}`;

  // Always MERGE explicit referencerContent with vault backlinks rather than replacing them
  // so cross-note links agree 100% with the target note's own numbering.
  const externalSources = getReferencingSources(plugin, file);
  if (referencerContent && referencerContent.length > 0) {
    externalSources.push({
      sourceFile: null,
      sourcePath: '__referencer__',
      text: referencerContent
    });
  }
  const extraKey = externalSources
    .map(s => `${s.sourcePath}:${s.text.length}:${s.text}`)
    .join('\0');

  const cached = equationCache.get(file.path);
  if (
    cached &&
    cached.content === content &&
    cached.extraKey === extraKey &&
    cached.settingsKey === settingsKey
  ) {
    syncSyntheticBlocksToCache(plugin, file, cached.result.byId);
    return cached.result;
  }

  const provider = new ActiveNoteEquationProvider(plugin.app);
  const equations = provider.getEquations(file, content, precomputedBlocks);

  // Build known block ID set FIRST so exact IDs like `eq-1` or `eq-step-1`
  // are never falsely split as sub-equation indices.
  const knownBlockIds = new Set<string>();
  for (const eq of equations) {
    if (eq.$blockId) {
      knownBlockIds.add(eq.$blockId);
    }
  }

  const referenceMap = new Map<string, ReferenceInfo>();
  const recordReference = (rawSubpath: string) => {
    const resolved = resolveEquationSubpath(rawSubpath, knownBlockIds);
    if (!resolved) return;
    let refInfo = referenceMap.get(resolved.blockId);
    if (!refInfo) {
      refInfo = { totalCount: 0, subIndices: new Set() };
      referenceMap.set(resolved.blockId, refInfo);
    }
    refInfo.totalCount++;
    if (resolved.subIndex !== undefined) {
      refInfo.subIndices.add(resolved.subIndex);
    }
  };

  // 1a. Scan target document itself (strict wikilinks only, outside code blocks/spans).
  const maskedSelf = stripCodeForLinkScan(content);
  WIKILINK_EQ_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKILINK_EQ_RE.exec(maskedSelf)) !== null) {
    if (isEscapedAt(maskedSelf, match.index)) continue;
    const rawLinkPath = match[1].trim();
    const rawEqId = match[2];
    if (!rawLinkPath || linkPathTargetsFile(plugin, rawLinkPath, file.path, file)) {
      recordReference(rawEqId);
    }
  }

  // 1b. Scan external referencing sources, verifying each link actually targets `file`.
  for (const src of externalSources) {
    if (!src.text.includes('#^eq-')) continue;
    const maskedSrc = stripCodeForLinkScan(src.text);
    let localIdsInSrc: Set<string> | null = null;
    let isSupplementCache: boolean | null = null;

    WIKILINK_EQ_RE.lastIndex = 0;
    while ((match = WIKILINK_EQ_RE.exec(maskedSrc)) !== null) {
      if (isEscapedAt(maskedSrc, match.index)) continue;
      const rawLinkPath = match[1].trim();
      const rawEqId = match[2];

      let targetsThisFile = false;
      if (rawLinkPath) {
        targetsThisFile = linkPathTargetsFile(plugin, rawLinkPath, src.sourcePath, file);
      } else if (src.sourceFile) {
        localIdsInSrc ??= collectDefinedEqIds(src.text);
        const resolvedEq = resolveEquationSubpath(rawEqId, knownBlockIds);
        const isLocalInSrc = Boolean(
          localIdsInSrc.has(rawEqId) || (resolvedEq && localIdsInSrc.has(resolvedEq.blockId))
        );
        if (!isLocalInSrc) {
          isSupplementCache ??= resolveSupplementEntry(
            plugin,
            src.sourceFile,
            src.text,
            file
          ).isSupplement;
          targetsThisFile = isSupplementCache;
        }
      } else {
        // Explicit referencerContent passed directly (e.g. unit test or supplement caller):
        // match short-form links only if they exist in this file.
        const resolvedEq = resolveEquationSubpath(rawEqId, knownBlockIds);
        targetsThisFile = Boolean(resolvedEq && knownBlockIds.has(resolvedEq.blockId));
      }

      if (targetsThisFile) {
        recordReference(rawEqId);
      }
    }
  }

  const byId = new Map<string, EquationBlock>();
  const ordered: EquationBlock[] = [];
  const obsitexConfigs = parsePositionalObsitexConfigs(content);
  const shouldNumberAll = !settings.numberOnlyReferencedEquations;
  let configIdx = 0;
  let currentPrefix = settings.eqNumberPrefix;
  let equationCount = 0;
  const eqSuffix = settings.eqNumberSuffix;

  const lineStarts = computeLineStarts(content);
  const getEqOffset = (eq: EquationBlock): number => {
    if (eq.$pos?.start?.offset && eq.$pos.start.offset > 0) {
      return eq.$pos.start.offset;
    }
    const line = eq.$pos?.start?.line ?? 0;
    return lineStarts[Math.min(line, lineStarts.length - 1)] ?? 0;
  };

  // 2. Assign virtual numbers in document order across ALL equations.
  for (let ordinal = 0; ordinal < equations.length; ordinal++) {
    const eq = equations[ordinal];
    eq.$ordinal = ordinal;
    const eqOffset = getEqOffset(eq);

    while (configIdx < obsitexConfigs.length && obsitexConfigs[configIdx].from < eqOffset) {
      const cfg = obsitexConfigs[configIdx].config;
      if (cfg.eqPrefix !== undefined) {
        currentPrefix = cfg.eqPrefix;
      }
      if (cfg.eqContinuity === false) {
        equationCount = 0;
      }
      configIdx++;
    }

    // Duplicate ID guard: do not let a second equation with the same ID overwrite the first
    // or double-count numbering.
    if (eq.$blockId && byId.has(eq.$blockId)) {
      eq.$printName = null;
      eq.$refName = null;
      ordered.push(eq);
      continue;
    }

    const refInfo = eq.$blockId ? referenceMap.get(eq.$blockId) : undefined;
    const backlinkCount = refInfo?.totalCount ?? 0;
    const subIndices = refInfo?.subIndices;

    eq.$subIndices = subIndices && subIndices.size > 0 ? subIndices : undefined;

    let printName: string | null = null;
    if (eq.$manualTag) {
      // Preserve explicit user-authored \tag{...} / \tag*{...} without stealing a sequential number.
      printName = `(${eq.$manualTag})`;
    } else if (shouldNumberAll || backlinkCount > 0) {
      eq.$index = equationCount;
      const num = settings.eqNumberInit + equationCount;
      const convertedNum = CONVERTER[settings.eqNumberStyle](num);
      printName = `(${currentPrefix}${convertedNum}${eqSuffix})`;
      equationCount++;
    }

    eq.$printName = printName;
    eq.$refName =
      printName !== null ? settings.eqRefPrefix + printName + settings.eqRefSuffix : null;

    ordered.push(eq);
    if (eq.$blockId) {
      byId.set(eq.$blockId, eq);
    }
  }

  syncSyntheticBlocksToCache(plugin, file, byId);

  const result: NoteEquationsResult = { byId, ordered };
  equationCache.set(file.path, {
    content,
    extraKey,
    settingsKey,
    result
  });

  return result;
}

/**
 * Finds all equations in a file's content, counts their backlinks (including sub-references),
 * and assigns print/reference names. Returns a Map keyed by `$blockId`.
 */
export function processActiveNoteEquations(
  plugin: LatexReferencer,
  file: TFile,
  content: string,
  referencerContent?: string,
  precomputedBlocks?: readonly MathBlockRange[]
): Map<string, EquationBlock> {
  return processNoteEquationsDetailed(plugin, file, content, referencerContent, precomputedBlocks)
    .byId;
}
