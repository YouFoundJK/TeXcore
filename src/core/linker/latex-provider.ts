import { App, MarkdownView, TFile, HeadingSubpathResult, BlockSubpathResult } from 'obsidian';
import type LatexReferencer from 'main';
import { processActiveNoteEquations } from '../equations/numbering';
import {
  findEquationInSupplements,
  resolveSupplementEntry
} from '../equations/supplement-resolver';
import { getLiveOrCachedFileText } from '../vault-cache';
import { LinkSourceContext, Provider } from './provider-link-render';
import { resolveEquationSubpath } from 'utils/parse';
import { EquationBlock } from 'types';

export interface ResolvedMathLink {
  displayText: string;
  resolvedLinktext: string;
}

export class LatexLinkProvider extends Provider {
  app: App;

  constructor(public plugin: LatexReferencer) {
    super();
    this.app = plugin.app;
  }

  provide(
    parsedLinktext: { path: string; subpath: string },
    targetFile: TFile | null,
    targetSubpathResult: HeadingSubpathResult | BlockSubpathResult | null,
    sourceContext?: LinkSourceContext
  ): string | null {
    return (
      this.provideDetailed(parsedLinktext, targetFile, targetSubpathResult, sourceContext)
        ?.displayText ?? null
    );
  }

  provideDetailed(
    parsedLinktext: { path: string; subpath: string },
    targetFile: TFile | null,
    _targetSubpathResult: HeadingSubpathResult | BlockSubpathResult | null,
    sourceContext?: LinkSourceContext
  ): ResolvedMathLink | null {
    if (!targetFile || !parsedLinktext.subpath || !parsedLinktext.subpath.startsWith('#^')) {
      return null;
    }

    // Preliminary guard: must look like an equation link.
    const preliminary = resolveEquationSubpath(parsedLinktext.subpath);
    if (!preliminary) {
      return null;
    }

    // Resolve sourceFile strictly from sourceContext.path first (never rely on active pane focus!).
    let sourceFile: TFile | null = null;
    let sourceContent: string | null = null;

    if (sourceContext?.path) {
      sourceFile =
        this.app.vault?.getFileByPath?.(sourceContext.path) ??
        (targetFile.path === sourceContext.path ? targetFile : null);
      if (sourceContext.content !== undefined) {
        sourceContent = sourceContext.content;
      } else if (sourceFile) {
        sourceContent = getLiveOrCachedFileText(this.plugin, sourceFile);
      }
    }

    // Fallback to active MarkdownView ONLY when sourceContext was omitted (e.g. unit tests).
    if (!sourceFile || sourceContent === null) {
      const activeView =
        typeof this.app.workspace?.getActiveViewOfType === 'function'
          ? this.app.workspace.getActiveViewOfType(MarkdownView)
          : null;
      if (!sourceFile && activeView?.file) {
        sourceFile = activeView.file;
      }
      if (sourceContent === null && sourceFile && activeView?.file?.path === sourceFile.path) {
        if (typeof activeView.getViewData === 'function') {
          sourceContent = activeView.getViewData();
        }
      }
      if (sourceContent === null && sourceFile) {
        sourceContent = getLiveOrCachedFileText(this.plugin, sourceFile);
      }
    }

    if (!sourceFile || sourceContent === null) {
      return null;
    }

    const settings = this.plugin.settings;
    let targetEquation: EquationBlock | undefined;
    let effectiveTargetFile: TFile = targetFile;
    let supplementAlias = '';
    let isSupplementLink = false;
    let resolvedSubIndex: number | undefined;
    let isCrossFileRedirect = false;

    if (targetFile.path === sourceFile.path) {
      const equations = processActiveNoteEquations(this.plugin, sourceFile, sourceContent);
      const localResolved = resolveEquationSubpath(parsedLinktext.subpath, equations);
      if (localResolved) {
        resolvedSubIndex = localResolved.subIndex;
        targetEquation = equations.get(localResolved.blockId);
      }

      // Fallback: if equation blockId is not in the source file, search its configured supplements
      // using the FULL subpath so sub-equations like `#^eq-align-2` resolve properly.
      if (!targetEquation) {
        const suppMatch = findEquationInSupplements(
          this.plugin,
          sourceFile,
          sourceContent,
          parsedLinktext.subpath
        );
        if (suppMatch) {
          targetEquation = suppMatch.equation;
          effectiveTargetFile = suppMatch.file;
          supplementAlias = suppMatch.alias;
          resolvedSubIndex = suppMatch.subIndex;
          isSupplementLink = true;
          isCrossFileRedirect = true;
        }
      }
    } else {
      const suppEntry = resolveSupplementEntry(this.plugin, sourceFile, sourceContent, targetFile);
      if (!suppEntry.isSupplement) return null;

      isSupplementLink = true;
      supplementAlias = suppEntry.alias;

      const targetContent = getLiveOrCachedFileText(this.plugin, targetFile);
      if (!targetContent) {
        return null;
      }

      const targetEquations = processActiveNoteEquations(
        this.plugin,
        targetFile,
        targetContent,
        sourceContent
      );
      const targetResolved = resolveEquationSubpath(parsedLinktext.subpath, targetEquations);
      if (targetResolved) {
        resolvedSubIndex = targetResolved.subIndex;
        targetEquation = targetEquations.get(targetResolved.blockId);
      }
    }

    if (targetEquation?.$printName) {
      const rawEqNo = targetEquation.$printName.replace(/^\((.*)\)$/, '$1');
      let printName: string;

      if (isSupplementLink) {
        if (resolvedSubIndex !== undefined) {
          printName = supplementAlias
            ? `(${supplementAlias}-${rawEqNo}.${resolvedSubIndex})`
            : `(${rawEqNo}.${resolvedSubIndex})`;
        } else {
          printName = supplementAlias
            ? `(${supplementAlias}-${rawEqNo})`
            : targetEquation.$printName;
        }
      } else if (resolvedSubIndex !== undefined) {
        printName = `(${rawEqNo}.${resolvedSubIndex})`;
      } else {
        printName = targetEquation.$printName;
      }

      let displayText = settings.eqRefPrefix + printName + settings.eqRefSuffix;
      if (settings.noteTitleInEquationLink && parsedLinktext.path) {
        displayText = `${effectiveTargetFile.basename} > ${displayText}`;
      }

      const resolvedLinktext = isCrossFileRedirect
        ? `${effectiveTargetFile.path}${parsedLinktext.subpath}`
        : `${parsedLinktext.path}${parsedLinktext.subpath}`;

      return { displayText, resolvedLinktext };
    }

    return null;
  }
}
