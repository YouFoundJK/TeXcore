import { setIcon } from 'obsidian';
import { Extension, Prec } from '@codemirror/state';
import { EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { setCssProps, showNotice } from 'utils/obsidian';
import { findTikzBlockAtPos } from 'utils/cm-utils';
import type LatexReferencer from '../../main';

interface CleanableDiv extends HTMLDivElement {
  _cleanup?: () => void;
}

function filterUsedFontFaces(tikzCss: string, svgEl: SVGElement): string {
  const usedFonts = new Set<string>();
  const fontRe = /font-family\s*:\s*['"]?([^;'"]+)['"]?/gi;
  const serialized = svgEl.outerHTML;
  let m: RegExpExecArray | null;
  while ((m = fontRe.exec(serialized)) !== null) {
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/^['"]|['"]$/g, '');
      if (name) usedFonts.add(name.toLowerCase());
    }
  }
  if (usedFonts.size === 0) return '';

  const faceRe = /@font-face\s*\{[^}]*\}/gi;
  const kept: string[] = [];
  while ((m = faceRe.exec(tikzCss)) !== null) {
    const block = m[0];
    const fam = block
      .match(/font-family\s*:\s*['"]?([^;'"]+)['"]?/i)?.[1]
      ?.trim()
      .toLowerCase();
    if (fam && usedFonts.has(fam)) {
      kept.push(block);
    }
  }
  return kept.join('\n');
}

class TikzLivePreviewOverlay {
  private overlayEl: HTMLDivElement | null = null;
  private containerEl: HTMLDivElement | null = null;
  private currentSource = '';
  private debounceTimeout: number | null = null;
  private isDragging = false;
  private startX = 0;
  private startY = 0;
  private startLeft = 0;
  private startTop = 0;

  constructor(
    private view: EditorView,
    private plugin: LatexReferencer
  ) {}

  public updateSource(source: string): void {
    this.ensureOverlayCreated();

    if (this.currentSource === source) {
      return;
    }
    this.currentSource = source;

    if (this.debounceTimeout !== null) {
      window.clearTimeout(this.debounceTimeout);
    }
    this.debounceTimeout = window.setTimeout(() => {
      this.renderTikz();
    }, 300);
  }

  private ensureOverlayCreated(): void {
    if (this.overlayEl) return;

    const doc = this.view.dom.ownerDocument;
    if (this.plugin.isTikzEditorOpen || doc.querySelector('.tikz-editor-modal')) {
      this.destroy();
      return;
    }

    this.overlayEl = doc.createElement('div');
    this.overlayEl.classList.add('tikz-live-preview-overlay');

    const handleEl = doc.createElement('div');
    handleEl.classList.add('tikz-live-preview-handle');

    const titleEl = doc.createElement('span');
    titleEl.textContent = 'TikZ live preview';
    handleEl.appendChild(titleEl);

    const buttonGroup = doc.createElement('div');
    buttonGroup.classList.add('tikz-live-preview-actions');

    const pencilBtn = doc.createElement('button');
    pencilBtn.classList.add('tikz-live-preview-icon-btn');
    pencilBtn.type = 'button';
    pencilBtn.title = 'Open TikZ editor';
    setIcon(pencilBtn, 'pencil');

    pencilBtn.onmousedown = (e: MouseEvent) => e.stopPropagation();
    pencilBtn.onclick = (e: MouseEvent) => {
      e.stopPropagation();
      const state = this.view.state;
      const pos = state.selection.main.head;
      const blockRange = findTikzBlockAtPos(state.doc, pos);
      if (!blockRange) {
        showNotice('Please place your cursor inside a TikZ block to edit.');
        return;
      }

      this.plugin.isTikzEditorOpen = true;
      this.destroy();

      void (async () => {
        const { TikzEditorModal } = await import('../tikz-editor/tikz-editor-modal');
        new TikzEditorModal(
          this.plugin.app,
          this.plugin,
          blockRange.source,
          (newSource: string) => {
            // Re-resolve the active TikZ block at current cursor position so background
            // edits during modal editing never corrupt surrounding Markdown.
            const liveRange = findTikzBlockAtPos(
              this.view.state.doc,
              this.view.state.selection.main.head
            );
            const target = liveRange ?? blockRange;
            const prefixedSource = target.calloutPrefix
              ? newSource
                  .split('\n')
                  .map(line => `${target.calloutPrefix}${line}`)
                  .join('\n')
              : newSource;
            const insertText = target.isEmpty ? `${prefixedSource}\n` : prefixedSource;
            this.view.dispatch({
              changes: {
                from: target.from,
                to: target.to,
                insert: insertText
              }
            });
            showNotice('TikZ block updated.');
          }
        ).open();
      })();
    };

    const exportBtn = doc.createElement('button');
    exportBtn.classList.add('tikz-live-preview-export-btn');
    exportBtn.type = 'button';
    exportBtn.textContent = 'Export SVG';
    exportBtn.onmousedown = (e: MouseEvent) => e.stopPropagation();
    exportBtn.onclick = (e: MouseEvent) => {
      e.stopPropagation();
      this.exportSvg();
    };

    buttonGroup.appendChild(pencilBtn);
    buttonGroup.appendChild(exportBtn);
    handleEl.appendChild(buttonGroup);
    this.overlayEl.appendChild(handleEl);

    this.containerEl = doc.createElement('div');
    this.containerEl.classList.add('tikz-live-preview-container', 'block-language-tikz');
    this.overlayEl.appendChild(this.containerEl);

    handleEl.onmousedown = (e: MouseEvent) => {
      if (!this.overlayEl) return;
      this.isDragging = true;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.startLeft = this.overlayEl.offsetLeft;
      this.startTop = this.overlayEl.offsetTop;
      e.preventDefault();
    };

    const mouseMoveHandler = (e: MouseEvent) => {
      if (!this.isDragging || !this.overlayEl) return;
      const dx = e.clientX - this.startX;
      const dy = e.clientY - this.startY;
      const win = doc.defaultView;
      if (!win) return;

      const maxLeft = Math.max(0, win.innerWidth - this.overlayEl.offsetWidth);
      const maxTop = Math.max(0, win.innerHeight - this.overlayEl.offsetHeight);
      const newLeft = Math.max(0, Math.min(this.startLeft + dx, maxLeft));
      const newTop = Math.max(0, Math.min(this.startTop + dy, maxTop));

      setCssProps(this.overlayEl, {
        left: `${newLeft}px`,
        top: `${newTop}px`,
        right: 'auto'
      });
    };

    const mouseUpHandler = () => {
      this.isDragging = false;
    };

    doc.addEventListener('mousemove', mouseMoveHandler);
    doc.addEventListener('mouseup', mouseUpHandler);

    (this.overlayEl as CleanableDiv)._cleanup = () => {
      doc.removeEventListener('mousemove', mouseMoveHandler);
      doc.removeEventListener('mouseup', mouseUpHandler);
    };

    doc.body.appendChild(this.overlayEl);
    this.renderTikz();
  }

  private renderTikz(): void {
    if (!this.containerEl) return;
    this.containerEl.empty();

    if (!this.currentSource.trim() || !this.plugin.tikzRenderer) {
      return;
    }

    const source = this.currentSource;
    this.containerEl.createDiv({ text: 'Rendering TikZ diagram...' });

    this.plugin.tikzRenderer
      .render(source)
      .then(svg => {
        if (this.currentSource !== source || !this.containerEl) return;
        this.containerEl.empty();
        this.containerEl.appendChild(svg);
      })
      .catch((err: unknown) => {
        if (this.currentSource !== source || !this.containerEl) return;
        this.containerEl.empty();
        const errorEl = this.containerEl.createDiv({ cls: 'tikzjax-error' });
        const msg = err instanceof Error ? err.message : String(err);
        errorEl.textContent = `TikZJax error: ${msg}`;
      });
  }

  private exportSvg(): void {
    if (!this.containerEl) return;

    const svgEl = this.containerEl.querySelector('svg');
    if (!svgEl) {
      showNotice('No rendered TikZ SVG found to export yet.');
      return;
    }

    const doc = this.view.dom.ownerDocument;
    const svgClone = svgEl.cloneNode(true) as SVGElement;
    if (!svgClone.getAttribute('xmlns')) {
      svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }

    // Inline only @font-face rules actually referenced by this SVG (keeps file small!).
    const tikzStyle = doc.getElementById('tikzjax-css')?.textContent;
    if (tikzStyle) {
      const subsetCss = filterUsedFontFaces(tikzStyle, svgClone);
      if (subsetCss) {
        const styleEl = doc.createElementNS('http://www.w3.org/2000/svg', 'style');
        styleEl.textContent = subsetCss;
        svgClone.insertBefore(styleEl, svgClone.firstChild);
      }
    }

    const serializer = new XMLSerializer();
    const svgData = serializer.serializeToString(svgClone);

    const svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);

    const downloadLink = doc.createElement('a');
    downloadLink.href = svgUrl;
    downloadLink.download = 'tikz_diagram.svg';
    doc.body.appendChild(downloadLink);
    downloadLink.click();
    doc.body.removeChild(downloadLink);
    URL.revokeObjectURL(svgUrl);

    showNotice('TikZ diagram exported as SVG successfully.');
  }

  public destroy(): void {
    if (this.debounceTimeout !== null) {
      window.clearTimeout(this.debounceTimeout);
      this.debounceTimeout = null;
    }
    if (this.overlayEl) {
      const cleanable = this.overlayEl as CleanableDiv;
      cleanable._cleanup?.();
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    this.containerEl = null;
  }
}

export const createTikzLivePreviewPlugin = (plugin: LatexReferencer): Extension => {
  return Prec.highest(
    ViewPlugin.fromClass(
      class {
        private previewOverlay: TikzLivePreviewOverlay | null = null;

        constructor(private view: EditorView) {}

        update(update: ViewUpdate): void {
          if (!plugin.settings.enableTikzjax || plugin.isTikzEditorOpen) {
            this.cleanup();
            return;
          }

          const state = update.state;
          const pos = state.selection.main.head;
          const tikzBlock = findTikzBlockAtPos(state.doc, pos);

          if (tikzBlock) {
            if (!this.previewOverlay) {
              this.previewOverlay = new TikzLivePreviewOverlay(this.view, plugin);
            }
            this.previewOverlay.updateSource(tikzBlock.source);
          } else {
            this.cleanup();
          }
        }

        private cleanup(): void {
          if (this.previewOverlay) {
            this.previewOverlay.destroy();
            this.previewOverlay = null;
          }
        }

        destroy(): void {
          this.cleanup();
        }
      }
    )
  );
};
