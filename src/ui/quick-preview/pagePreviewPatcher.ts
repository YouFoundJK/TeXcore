import { MarkdownView, TFile, parseLinktext } from 'obsidian';
import { around } from 'monkey-around';
import type LatexReferencer from '../../main';
import { processActiveNoteEquations } from '../../core/equations/numbering';
import { findEquationInSupplements } from '../../core/equations/supplement-resolver';
import { getLiveOrCachedFileText } from '../../core/vault-cache';
import { EquationBlock } from '../../types';
import { resolveEquationSubpath } from '../../utils/parse';

/**
 * Patch Obsidian's core page-preview plugin to support equation reference links (#^eq-...)
 * across both active notes and external/supplement notes cleanly without throwing DOM block resolution errors.
 */
export function setupPagePreviewPatcher(plugin: LatexReferencer): void {
  const pagePreviewPlugin = plugin.app.internalPlugins.getPluginById('page-preview') as unknown as {
    enabled: boolean;
    instance: unknown;
  } | null;

  if (!pagePreviewPlugin?.enabled) {
    return;
  }

  const instance = pagePreviewPlugin.instance;
  const app = plugin.app;

  const uninstaller = around(instance as Record<string, unknown>, {
    onLinkHover(old: unknown) {
      const oldFunc = old as (
        this: unknown,
        hoverParent: unknown,
        targetEl: unknown,
        linktext: string,
        sourcePath: string,
        state: Record<string, unknown>
      ) => unknown;

      return function (
        this: unknown,
        hoverParent: unknown,
        targetEl: unknown,
        linktext: string,
        sourcePath: string,
        state: Record<string, unknown>
      ) {
        const { path, subpath } = parseLinktext(linktext);
        const preliminary = subpath ? resolveEquationSubpath(subpath) : null;

        if (preliminary) {
          const sourceFile = app.vault.getFileByPath(sourcePath) ?? app.workspace.getActiveFile();
          const targetFile = path
            ? app.metadataCache.getFirstLinkpathDest(path, sourcePath)
            : sourceFile;

          const activeView = app.workspace.getActiveViewOfType(MarkdownView);
          const sourceContent = sourceFile
            ? (getLiveOrCachedFileText(plugin, sourceFile) ??
              (activeView?.file?.path === sourceFile.path &&
              typeof activeView?.getViewData === 'function'
                ? activeView.getViewData()
                : null))
            : null;

          let targetEquation: EquationBlock | undefined;
          let effectiveTargetFile: TFile | null = targetFile instanceof TFile ? targetFile : null;

          if (targetFile instanceof TFile) {
            const targetContent =
              targetFile.path === sourceFile?.path && sourceContent !== null
                ? sourceContent
                : getLiveOrCachedFileText(plugin, targetFile);

            if (targetContent !== null) {
              const equations = processActiveNoteEquations(
                plugin,
                targetFile,
                targetContent,
                sourceContent ?? undefined
              );
              const resolved = resolveEquationSubpath(subpath, equations);
              if (resolved) {
                targetEquation = equations.get(resolved.blockId);
              }
            }

            if (!targetEquation && sourceFile && sourceContent !== null) {
              const suppMatch = findEquationInSupplements(
                plugin,
                sourceFile,
                sourceContent,
                subpath
              );
              if (suppMatch) {
                targetEquation = suppMatch.equation;
                effectiveTargetFile = suppMatch.file;
              }
            }
          }

          if (targetEquation && effectiveTargetFile) {
            const line = targetEquation.$position.start;
            const newState = { ...state, scroll: line };
            return oldFunc.call(
              this,
              hoverParent,
              targetEl,
              effectiveTargetFile.path,
              sourcePath,
              newState
            );
          }
        }

        return oldFunc.call(this, hoverParent, targetEl, linktext, sourcePath, state);
      };
    }
  });

  plugin.register(uninstaller);
}
