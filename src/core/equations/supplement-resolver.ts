import { TFile } from 'obsidian';
import type LatexReferencer from '../../main';
import { EquationBlock } from '../../types';
import { parseObsitexConfig } from '../../utils/obsitex';
import { resolveEquationSubpath } from '../../utils/parse';
import { getLiveOrCachedFileText } from '../vault-cache';
import { processActiveNoteEquations } from './numbering';

export interface SupplementMatch {
  file: TFile;
  alias: string;
  equation: EquationBlock;
  subIndex?: number;
}

/**
 * Single Source of Truth helper for reading configured `obsitex` supplement files
 * and finding cross-note equations without blocking disk I/O.
 */
export function resolveSupplementEntry(
  plugin: LatexReferencer,
  sourceFile: TFile,
  sourceContent: string,
  targetFile: TFile
): { isSupplement: boolean; alias: string } {
  const obsitexConfig = parseObsitexConfig(sourceContent);
  const supplements = obsitexConfig.supplements;
  if (!supplements) {
    return { isSupplement: false, alias: '' };
  }

  for (const [suppKey, alias] of Object.entries(supplements)) {
    const suppFile = plugin.app.metadataCache.getFirstLinkpathDest(suppKey, sourceFile.path);
    if (
      (suppFile && suppFile.path === targetFile.path) ||
      suppKey === targetFile.basename ||
      suppKey === targetFile.path
    ) {
      return { isSupplement: true, alias: alias || '' };
    }
  }

  return { isSupplement: false, alias: '' };
}

/**
 * Searches all configured `supplements` in `sourceContent` for an equation matching `rawSubpath`.
 * Resolves `rawSubpath` against each supplement's own known equation IDs so both exact IDs
 * (`eq-step-1`) and sub-equation references (`eq-align-2`) resolve accurately.
 */
export function findEquationInSupplements(
  plugin: LatexReferencer,
  sourceFile: TFile,
  sourceContent: string,
  rawSubpath: string
): SupplementMatch | null {
  const obsitexConfig = parseObsitexConfig(sourceContent);
  const supplements = obsitexConfig.supplements;
  if (!supplements) return null;

  for (const [suppKey, alias] of Object.entries(supplements)) {
    const suppFile = plugin.app.metadataCache.getFirstLinkpathDest(suppKey, sourceFile.path);
    if (!suppFile) continue;

    const suppContent = getLiveOrCachedFileText(plugin, suppFile);
    if (!suppContent) continue;

    const suppEquations = processActiveNoteEquations(plugin, suppFile, suppContent, sourceContent);
    const resolved = resolveEquationSubpath(rawSubpath, suppEquations);
    if (!resolved) continue;
    const foundEq = suppEquations.get(resolved.blockId);
    if (foundEq) {
      return {
        file: suppFile,
        alias: alias || '',
        equation: foundEq,
        subIndex: resolved.subIndex
      };
    }
  }

  return null;
}

/**
 * Returns all equation blocks across all configured `supplements` in `sourceContent`.
 */
export async function getAllSupplementEquations(
  plugin: LatexReferencer,
  sourceFile: TFile,
  sourceContent: string
): Promise<EquationBlock[]> {
  const obsitexConfig = parseObsitexConfig(sourceContent);
  const supplements = obsitexConfig.supplements;
  if (!supplements || Object.keys(supplements).length === 0) {
    return [];
  }

  const suppBlocks: EquationBlock[] = [];
  for (const [suppKey, alias] of Object.entries(supplements)) {
    const suppFile = plugin.app.metadataCache.getFirstLinkpathDest(suppKey, sourceFile.path);
    if (!suppFile) continue;

    const suppContent =
      getLiveOrCachedFileText(plugin, suppFile) ?? (await plugin.app.vault.cachedRead(suppFile));
    if (!suppContent) continue;

    const eqMap = processActiveNoteEquations(plugin, suppFile, suppContent, sourceContent);
    for (const eq of eqMap.values()) {
      const rawEqNo = eq.$printName ? eq.$printName.replace(/^\((.*)\)$/, '$1') : '';
      suppBlocks.push({
        ...eq,
        $supplementAlias: alias || undefined,
        $isSupplement: true,
        $printName: alias && rawEqNo ? `(${alias}-${rawEqNo})` : eq.$printName
      });
    }
  }

  return suppBlocks;
}
