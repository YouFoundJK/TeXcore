import {
  App,
  ButtonComponent,
  type FrontMatterCache,
  Modal,
  Setting,
  TFile,
  TFolder,
  loadPdfJs,
  normalizePath
} from 'obsidian';
import { PageSize } from 'features/export-pdf/constant';
import LatexReferencer from 'main';
import {
  buildPrintOptions,
  exportToPDF,
  getOutputFile,
  getOutputPath
} from 'features/export-pdf/pdf';
import { showNotice, setCssProps } from 'utils/obsidian';

interface FsPromisesModule {
  readFile(path: string, options: { encoding: string }): Promise<string>;
}

interface ElectronWebView extends HTMLIFrameElement {
  executeJavaScript(script: string): Promise<[number, number]>;
  insertCSS(css: string): Promise<void>;
  openDevTools(): void;
  printToPDF(options: Record<string, unknown>): Promise<ArrayBuffer>;
}

interface PdfJsViewport {
  width: number;
  height: number;
}

interface PdfJsRenderTask {
  promise: Promise<void>;
  cancel?: () => void;
}

interface PdfJsPageProxy {
  getViewport(params: { scale: number }): PdfJsViewport;
  render(params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfJsViewport;
  }): PdfJsRenderTask;
}

interface PdfJsDocumentProxy {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPageProxy>;
  destroy(): Promise<void>;
}

interface PdfJsLib {
  getDocument(src: { data: Uint8Array }): {
    promise: Promise<PdfJsDocumentProxy>;
  };
}

const getRequire = (): ((id: string) => unknown) | null => {
  if (typeof window !== 'undefined' && 'require' in window) {
    return (window as unknown as { require: (id: string) => unknown }).require;
  }
  return null;
};

const req = getRequire();
const fs = req ? (req('fs/promises') as FsPromisesModule) : null;
import {
  createWebview,
  fixDoc,
  getAllStyles,
  getPatchStyle,
  renderMarkdown,
  type ParamType
} from 'features/export-pdf/render';
import {
  isNumber,
  mm2px,
  safeParseFloat,
  safeParseInt,
  traverseFolder
} from 'features/export-pdf/utils';
import { Progress } from 'features/export-pdf/Progress';
import pLimit from 'p-limit';
export type PageSizeType = string | { width: number; height: number };

export interface TConfig {
  pageSize: string;
  pageWidth?: string;
  pageHeight?: string;

  marginType: string;
  open: boolean;
  landscape: boolean;
  scale: number;
  showTitle: boolean;
  displayHeader: boolean;
  displayFooter: boolean;

  marginTop?: string;
  marginBottom?: string;
  marginLeft?: string;
  marginRight?: string;

  cssSnippet?: string;

  multiple?: boolean;
}

export type DocType = { doc: Document; frontMatter?: FrontMatterCache; file: TFile };

type Callback = (conf: TConfig) => void;

function fullWidthButton(button: ButtonComponent) {
  setCssProps(button.buttonEl, {
    margin: '0 auto',
    width: '-webkit-fill-available'
  });
}

function setInputWidth(inputEl: HTMLInputElement) {
  setCssProps(inputEl, {
    width: '100px'
  });
}

interface CustomCssApp {
  customCss?: {
    snippets?: string[];
    enabledSnippets?: Set<string>;
  };
  vault: App['vault'] & {
    adapter: {
      basePath: string;
    };
  };
}

export class ExportConfigModal extends Modal {
  config: TConfig;
  canceled: boolean;
  multiplePdf?: boolean;
  callback!: Callback;
  file: TFile | TFolder;
  preview: ElectronWebView | null = null;
  webviews: ElectronWebView[];
  previewDiv!: HTMLDivElement;
  webviewHostEl!: HTMLDivElement;
  completed: boolean;
  docs: DocType[];
  title!: string;
  frontMatter!: FrontMatterCache;
  scale!: number;
  svelte: Progress | null = null;
  resizeObserver: ResizeObserver | null = null;
  private isModalOpen = false;
  private previewRenderSeq = 0;
  private previewDebounceTimer: number | null = null;
  private lastRenderedWidth = 0;
  private activePdfDocs: PdfJsDocumentProxy[] = [];

  constructor(
    public plugin: LatexReferencer,
    file: TFile | TFolder,
    multiplePdf?: boolean
  ) {
    super(plugin.app);
    this.canceled = true;
    this.file = file;
    this.completed = false;
    this.docs = [];
    this.scale = 0.75;
    this.webviews = [];
    this.multiplePdf = multiplePdf;

    this.config = {
      pageSize: 'A4',
      marginType: '1',
      showTitle: plugin.settings.showTitle ?? true,
      open: true,
      scale: 100,
      landscape: false,
      marginTop: '10',
      marginBottom: '10',
      marginLeft: '10',
      marginRight: '10',
      displayHeader: plugin.settings.displayHeader ?? true,
      displayFooter: plugin.settings.displayFooter ?? true,
      cssSnippet: '0',
      ...(plugin.settings?.prevConfig ?? {})
    };
  }

  getFileCache(file: TFile) {
    return this.app.metadataCache.getFileCache(file);
  }

  async getAllFiles() {
    const app = this.plugin.app;
    const data: ParamType[] = [];
    const docs: DocType[] = [];
    if (this.file instanceof TFolder) {
      const files = traverseFolder(this.file);
      for (const file of files) {
        data.push({
          app,
          file,
          config: this.config
        });
      }
    } else {
      const { doc, frontMatter, file } = await renderMarkdown({
        app,
        file: this.file,
        config: this.config
      });
      docs.push({ doc, frontMatter, file });
      if (frontMatter.toc) {
        const files = this.parseToc(doc);
        for (const item of files) {
          data.push({
            app,
            file: item.file,
            config: this.config,
            extra: item
          });
        }
      }
    }
    return { data, docs };
  }

  async renderFiles(data: ParamType[], docs?: DocType[], cb?: (i: number) => void) {
    const concurrency = safeParseInt(this.plugin.settings.concurrency) || 5;
    const limit = pLimit(concurrency);

    const inputs = data.map((param, i) =>
      limit(async () => {
        const res = await renderMarkdown(param);
        cb?.(i);
        return res;
      })
    );
    let _docs = [...(docs ?? []), ...(await Promise.all(inputs))];

    if (!this.multiplePdf) {
      _docs = this.mergeDoc(_docs);
    }
    this.docs = _docs.map(({ doc, ...rest }) => {
      return { ...rest, doc: fixDoc(doc, doc.title) };
    });
  }
  parseToc(doc: Document) {
    if (!(this.file instanceof TFile)) return [];
    const cache = this.getFileCache(this.file);
    const results =
      cache?.links
        ?.map(({ link, displayText }) => {
          const id: string = crypto.randomUUID();
          const elem = doc.querySelector(`a[data-href="${link}"]`) as HTMLAnchorElement;
          if (elem) {
            elem.href = `#${id}`;
          }
          const target = this.plugin.app.metadataCache.getFirstLinkpathDest(link, this.file.path);
          if (!(target instanceof TFile)) {
            return null;
          }
          return {
            title: displayText,
            file: target,
            id
          };
        })
        .filter(
          (item): item is { title: string | undefined; file: TFile; id: string } => item !== null
        ) ?? [];
    return results;
  }

  mergeDoc(docs: DocType[]) {
    const { doc: doc0, frontMatter, file } = docs[0];
    const sections = [];
    for (const { doc, file } of docs) {
      const element = doc.querySelector('.markdown-preview-view');

      if (element) {
        const section = doc0.createElement('section');
        section.dataset.sourceTitle = file.basename;
        Array.from(element.children).forEach(child => {
          section.appendChild(doc0.importNode(child, true));
        });

        sections.push(section);
      }
    }
    const root = doc0.querySelector('.markdown-preview-view');
    if (root) {
      root.innerHTML = '';
    }
    sections.forEach(section => {
      root?.appendChild(section);
    });

    return [{ doc: doc0, frontMatter, file }];
  }

  calcPageSize(_element?: HTMLDivElement, config?: TConfig) {
    const { pageSize, pageWidth, pageHeight, landscape } = config ?? this.config;
    const [rawW, rawH] = PageSize?.[pageSize] ?? [
      safeParseFloat(pageWidth, 210),
      safeParseFloat(pageHeight, 297)
    ];
    const w = landscape ? rawH : rawW;
    const h = landscape ? rawW : rawH;
    const pagePxW = Math.max(300, mm2px(w));
    const pagePxH = Math.max(300, mm2px(h));

    if (this.webviewHostEl) {
      setCssProps(this.webviewHostEl, {
        width: `${pagePxW}px`,
        height: `${pagePxH}px`
      });
    }

    this.webviews.forEach(wb => {
      setCssProps(wb, {
        transform: 'none',
        width: `${pagePxW}px`,
        height: `${pagePxH}px`
      });
    });
    return 1;
  }

  private async destroyActivePdfDocs() {
    const docsToDestroy = this.activePdfDocs.splice(0, this.activePdfDocs.length);
    await Promise.all(
      docsToDestroy.map(async pdfDoc => {
        try {
          await pdfDoc.destroy();
        } catch {
          // Ignore PDF.js cleanup errors
        }
      })
    );
  }

  schedulePreviewUpdate(delayMs = 200) {
    if (this.previewDebounceTimer !== null) {
      window.clearTimeout(this.previewDebounceTimer);
      this.previewDebounceTimer = null;
    }
    if (delayMs <= 0) {
      void this.renderPdfPreview();
      return;
    }
    this.previewDebounceTimer = window.setTimeout(() => {
      this.previewDebounceTimer = null;
      void this.renderPdfPreview();
    }, delayMs);
  }

  async renderPdfPreview() {
    if (!this.isModalOpen || !this.previewDiv || this.webviews.length === 0) {
      return;
    }

    const seq = ++this.previewRenderSeq;
    this.calcPageSize();

    if (this.previewDiv.childElementCount === 0) {
      this.previewDiv.createDiv({
        cls: 'pdf-preview-status',
        text: 'Compiling PDF preview...'
      });
    }

    let pdfjsLib: PdfJsLib;
    try {
      pdfjsLib = (await loadPdfJs()) as PdfJsLib;
    } catch (err) {
      console.error('[PDF Export] Failed to load PDF.js for preview:', err);
      if (seq === this.previewRenderSeq && this.isModalOpen) {
        this.previewDiv.empty();
        this.previewDiv.createDiv({
          cls: 'pdf-preview-status',
          text: 'Unable to load PDF preview renderer.'
        });
      }
      return;
    }

    const rawContainerWidth = this.previewDiv.clientWidth;
    const targetCssWidth = Math.max(280, (rawContainerWidth > 80 ? rawContainerWidth : 720) - 48);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const newPdfDocs: PdfJsDocumentProxy[] = [];
    const sections: HTMLDivElement[] = [];

    try {
      for (let i = 0; i < this.webviews.length; i++) {
        if (seq !== this.previewRenderSeq || !this.isModalOpen) {
          await Promise.all(newPdfDocs.map(d => d.destroy().catch(() => undefined)));
          return;
        }

        const wb = this.webviews[i];
        const docEntry = this.docs[i];
        const printOptions = buildPrintOptions(
          { ...this.plugin.settings, ...this.config },
          docEntry?.frontMatter
        );

        const buffer = await wb.printToPDF(printOptions);
        if (seq !== this.previewRenderSeq || !this.isModalOpen) {
          await Promise.all(newPdfDocs.map(d => d.destroy().catch(() => undefined)));
          return;
        }

        const pdfBytes = new Uint8Array(buffer.slice(0));
        const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
        newPdfDocs.push(pdfDoc);

        if (seq !== this.previewRenderSeq || !this.isModalOpen) {
          await Promise.all(newPdfDocs.map(d => d.destroy().catch(() => undefined)));
          return;
        }

        const sectionEl = this.previewDiv.ownerDocument.createElement('div');
        sectionEl.className = 'pdf-pages-section';

        if (this.multiplePdf && docEntry) {
          sectionEl.createDiv({
            text: `${i + 1}. ${docEntry.doc.title}`,
            cls: 'filename'
          });
        }

        const totalPages = pdfDoc.numPages;
        for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
          if (seq !== this.previewRenderSeq || !this.isModalOpen) {
            await Promise.all(newPdfDocs.map(d => d.destroy().catch(() => undefined)));
            return;
          }

          const page = await pdfDoc.getPage(pageNum);
          const baseViewport = page.getViewport({ scale: 1 });
          const cssScale = targetCssWidth / Math.max(1, baseViewport.width);
          const cssW = Math.max(1, Math.floor(baseViewport.width * cssScale));
          const cssH = Math.max(1, Math.floor(baseViewport.height * cssScale));
          const renderViewport = page.getViewport({ scale: cssScale * dpr });

          const cardEl = sectionEl.createDiv({ cls: 'pdf-page-card' });
          const canvas = cardEl.createEl('canvas', { cls: 'pdf-page-canvas' });
          canvas.width = Math.max(1, Math.floor(renderViewport.width));
          canvas.height = Math.max(1, Math.floor(renderViewport.height));
          setCssProps(canvas, {
            width: `${cssW}px`,
            height: `${cssH}px`
          });

          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({
              canvasContext: ctx,
              viewport: renderViewport
            }).promise;
          }

          const pageWidthMm = Math.round((baseViewport.width * 25.4) / 72);
          const pageHeightMm = Math.round((baseViewport.height * 25.4) / 72);
          const footerLabel =
            this.config.pageSize === 'Custom'
              ? `Page ${pageNum} of ${totalPages} (${pageWidthMm}×${pageHeightMm} mm)`
              : `Page ${pageNum} of ${totalPages}`;
          cardEl.createDiv({
            cls: 'pdf-page-footer',
            text: footerLabel
          });
        }

        sections.push(sectionEl);
      }

      if (seq !== this.previewRenderSeq || !this.isModalOpen) {
        await Promise.all(newPdfDocs.map(d => d.destroy().catch(() => undefined)));
        return;
      }

      const prevScrollTop = this.previewDiv.scrollTop;
      await this.destroyActivePdfDocs();
      this.activePdfDocs.push(...newPdfDocs);
      this.lastRenderedWidth = rawContainerWidth;

      this.previewDiv.empty();
      for (const sectionEl of sections) {
        this.previewDiv.appendChild(sectionEl);
      }
      this.previewDiv.scrollTop = prevScrollTop;
    } catch (err) {
      await Promise.all(newPdfDocs.map(d => d.destroy().catch(() => undefined)));
      console.error('[PDF Export] Failed to compile multi-page PDF preview:', err);
      if (seq === this.previewRenderSeq && this.isModalOpen) {
        this.previewDiv.empty();
        this.previewDiv.createDiv({
          cls: 'pdf-preview-status',
          text: `Failed to generate PDF preview: ${err instanceof Error ? err.message : String(err)}`
        });
      }
    }
  }

  makeWebviewJs(doc: Document) {
    const hostDoc = typeof activeDocument !== 'undefined' ? activeDocument : document;
    const bodyHtml = JSON.stringify(encodeURIComponent(doc.body.innerHTML));
    const headHtml = JSON.stringify(encodeURIComponent(hostDoc.head.innerHTML));
    const bodyClass = JSON.stringify(hostDoc.body.getAttribute('class') ?? '');
    const bodyStyle = JSON.stringify(hostDoc.body.getAttribute('style') ?? '');
    const safeTitle = JSON.stringify(doc.title ?? '');

    return `
      document.body.innerHTML = decodeURIComponent(${bodyHtml});
      document.head.innerHTML = decodeURIComponent(${headHtml});

      function decodeAndReplaceEmbed(element) {
        try {
          const encoded = element.getAttribute("data-texcore-embed-html");
          if (encoded !== null) {
            element.removeAttribute("data-texcore-embed-html");
            element.innerHTML = decodeURIComponent(encoded);
          } else if (element.innerHTML) {
            element.innerHTML = decodeURIComponent(element.innerHTML);
          }
          const newEmbeds = element.querySelectorAll("span.markdown-embed");
          newEmbeds.forEach(decodeAndReplaceEmbed);
        } catch (err) {}
      }

      document.querySelectorAll("span.markdown-embed").forEach(decodeAndReplaceEmbed);

      document.body.setAttribute("class", ${bodyClass});
      document.body.setAttribute("style", ${bodyStyle});
      document.body.classList.add("theme-light");
      document.body.classList.remove("theme-dark");
      document.title = ${safeTitle};
    `;
  }

  /**
   * Append hidden offscreen webview and wait until DOM, styles, and scripts are ready for printToPDF.
   */
  async appendWebview(e: HTMLDivElement, doc: Document): Promise<void> {
    const webview = createWebview(1) as unknown as ElectronWebView;
    const preview = e.appendChild(webview);
    this.webviews.push(preview);
    this.preview = preview;

    return new Promise<void>(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(safetyTimer);
        resolve();
      };

      const safetyTimer = window.setTimeout(finish, 15000);

      preview.addEventListener(
        'dom-ready',
        () => {
          void (async () => {
            try {
              const styles = getAllStyles();
              for (const css of styles) {
                await preview.insertCSS(css);
              }
              if (this.config.cssSnippet && this.config.cssSnippet !== '0') {
                try {
                  let cssSnippet: string | null = null;
                  const adapter = this.app.vault?.adapter;
                  if (adapter && typeof adapter.read === 'function') {
                    try {
                      cssSnippet = await adapter.read(this.config.cssSnippet);
                    } catch {
                      cssSnippet = null;
                    }
                  }
                  if (cssSnippet === null && fs) {
                    cssSnippet = await fs.readFile(this.config.cssSnippet, {
                      encoding: 'utf8'
                    });
                  }
                  if (cssSnippet !== null) {
                    const printCss = cssSnippet.replaceAll(/@media print\s*{([^}]+)}/g, '$1');
                    await preview.insertCSS(printCss);
                    await preview.insertCSS(cssSnippet);
                  }
                } catch {
                  // Ignore snippet loading issues
                }
              }
              await preview.executeJavaScript(this.makeWebviewJs(doc));
              const patchStyles = getPatchStyle();
              for (const css of patchStyles) {
                await preview.insertCSS(css);
              }
              await preview.executeJavaScript(
                'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r([document.body.offsetWidth, document.body.offsetHeight]))))'
              );
              this.completed = true;
            } catch (err) {
              console.error('[PDF Export] Error initializing offscreen print webview:', err);
            } finally {
              finish();
            }
          })();
        },
        { once: true }
      );
    });
  }

  async appendWebviews(el: HTMLDivElement, render = true) {
    this.webviews = [];
    this.preview = null;
    if (this.webviewHostEl) {
      this.webviewHostEl.empty();
    }

    if (render) {
      el.empty();
      this.svelte = new Progress({
        target: el,
        props: {
          startCount: 5
        }
      });
      const { data, docs } = await this.getAllFiles();
      if (this.svelte) {
        this.svelte.initRenderStates(data);
        await this.renderFiles(data, docs, i => this.svelte?.updateRenderStates(i));
      }
      el.empty();
    }

    if (!this.isModalOpen) {
      return;
    }

    this.calcPageSize();
    const hostTarget = this.webviewHostEl ?? el;
    await Promise.all(
      (this.docs ?? []).map(async ({ doc }) => {
        const div = hostTarget.createDiv({ attr: { class: 'webview-wrapper' } });
        await this.appendWebview(div, doc);
      })
    );

    await this.renderPdfPreview();
  }

  async onOpen() {
    this.isModalOpen = true;
    this.contentEl.empty();
    this.modalEl.addClass('better-export-pdf-modal');
    setCssProps(this.containerEl, {
      '--dialog-width': '92vw',
      '--dialog-height': '90vh'
    });

    this.titleEl.setText('Export to PDF');
    const wrapper = this.contentEl.createDiv({ attr: { id: 'better-export-pdf' } });
    this.webviewHostEl = wrapper.createDiv({ attr: { class: 'pdf-webview-host' } });

    const title = this.file instanceof TFile ? this.file.basename : this.file.name;

    this.previewDiv = wrapper.createDiv({ attr: { class: 'pdf-preview' } }, el => {
      el.empty();
      this.resizeObserver = new ResizeObserver(() => {
        if (this.webviews.length > 0 && Math.abs(el.clientWidth - this.lastRenderedWidth) > 40) {
          this.schedulePreviewUpdate(250);
        }
      });
      this.resizeObserver.observe(el);
      void (async () => {
        await this.appendWebviews(el);
      })();
    });

    const contentEl = wrapper.createDiv({ attr: { class: 'setting-wrapper' } });
    contentEl.addEventListener('keyup', event => {
      if (event.key === 'Enter') {
        void handleExport();
      }
    });
    this.generateForm(contentEl);

    const handleExport = async () => {
      this.plugin.settings.prevConfig = this.config;
      await this.plugin.saveSettings();
      if (this.config['pageSize'] === 'Custom') {
        if (
          !isNumber(this.config['pageWidth'] ?? '') ||
          !isNumber(this.config['pageHeight'] ?? '')
        ) {
          showNotice('When the page size is Custom, the Width/Height cannot be empty.');
          return;
        }
      }

      if (this.multiplePdf) {
        const outputPath = await getOutputPath(title);
        if (outputPath) {
          const baseCounts = new Map<string, number>();
          for (const d of this.docs) {
            baseCounts.set(d.file.basename, (baseCounts.get(d.file.basename) ?? 0) + 1);
          }
          await Promise.all(
            this.webviews.map(async (wb, i) => {
              const docFile = this.docs[i].file;
              const isColliding = (baseCounts.get(docFile.basename) ?? 0) > 1;
              const safeName = isColliding
                ? docFile.path.replace(/\.md$/i, '').replace(/[/\\]/g, '-')
                : docFile.basename;
              await exportToPDF(
                `${outputPath}/${safeName}.pdf`,
                { ...this.plugin.settings, ...this.config },
                wb,
                this.docs[i]
              );
            })
          );
          this.close();
        }
      } else {
        const outputFile = await getOutputFile(title, this.plugin.settings.isTimestamp);
        if (outputFile) {
          await exportToPDF(
            outputFile,
            { ...this.plugin.settings, ...this.config },
            this.webviews[0],
            this.docs[0]
          );
          this.close();
        }
      }
    };

    new Setting(contentEl).setHeading().addButton(button => {
      button.setButtonText('Export').onClick(() => {
        void handleExport();
      });
      button.setCta();
      fullWidthButton(button);
    });

    new Setting(contentEl).setHeading().addButton(button => {
      button.setButtonText('Refresh').onClick(() => {
        void (async () => {
          await this.appendWebviews(this.previewDiv);
        })();
      });
      fullWidthButton(button);
    });

    const debugEl = new Setting(contentEl).setHeading().addButton(button => {
      button.setButtonText('Debug').onClick(() => {
        void (async () => {
          this.preview?.openDevTools();
        })();
      });
      fullWidthButton(button);
    });
    debugEl.settingEl.hidden = !this.plugin.settings.debug;
  }

  private generateForm(contentEl: HTMLDivElement) {
    new Setting(contentEl).setName('Include file name as title').addToggle(toggle =>
      toggle
        .setTooltip('Include file name as title')
        .setValue(this.config['showTitle'])
        .onChange(async value => {
          this.config['showTitle'] = value;
          await Promise.all(
            this.webviews.map(async (wv, i) => {
              const _title = this.docs[i]?.doc?.querySelector('h1.__title__') as HTMLHeadingElement;
              if (_title) {
                setCssProps(_title, { display: value ? 'block' : 'none' });
              }
              await wv.executeJavaScript(`
                var _title = document.querySelector("h1.__title__");
                if (_title) {
                  _title.style.display = "${value ? 'block' : 'none'}";
                }
                [0, 0];
              `);
            })
          );
          this.schedulePreviewUpdate(50);
        })
    );
    const pageSizes: string[] = [
      'A0',
      'A1',
      'A2',
      'A3',
      'A4',
      'A5',
      'A6',
      'Legal',
      'Letter',
      'Tabloid',
      'Ledger',
      'Custom'
    ];
    new Setting(contentEl).setName('Page size').addDropdown(dropdown => {
      dropdown
        .addOptions(Object.fromEntries(pageSizes.map(size => [size, size])))
        .setValue(this.config.pageSize)
        .onChange((value: string) => {
          this.config['pageSize'] = value;
          sizeEl.settingEl.hidden = value !== 'Custom';
          this.calcPageSize();
          this.schedulePreviewUpdate(50);
        });
    });

    const sizeEl = new Setting(contentEl)
      .setName('Width/height')
      .addText(text => {
        setInputWidth(text.inputEl);
        text
          .setPlaceholder('Width')
          .setValue(this.config['pageWidth'] as string)
          .onChange(value => {
            this.config['pageWidth'] = value;
            this.calcPageSize();
            this.schedulePreviewUpdate(350);
          });
      })
      .addText(text => {
        setInputWidth(text.inputEl);
        text
          .setPlaceholder('Height')
          .setValue(this.config['pageHeight'] as string)
          .onChange(value => {
            this.config['pageHeight'] = value;
            this.calcPageSize();
            this.schedulePreviewUpdate(350);
          });
      });

    sizeEl.settingEl.hidden = this.config['pageSize'] !== 'Custom';

    new Setting(contentEl)
      .setName('Margin')
      .setDesc('The unit is millimeters.')
      .addDropdown(dropdown => {
        dropdown
          .addOption('0', 'None')
          .addOption('1', 'Default')
          .addOption('2', 'Small')
          .addOption('3', 'Custom')
          .setValue(this.config['marginType'])
          .onChange((value: string) => {
            this.config['marginType'] = value;
            if (value === '3') {
              topEl.settingEl.hidden = false;
              btmEl.settingEl.hidden = false;
            } else {
              topEl.settingEl.hidden = true;
              btmEl.settingEl.hidden = true;
            }
            this.schedulePreviewUpdate(50);
          });
      });

    const topEl = new Setting(contentEl)
      .setName('Top/bottom')
      .addText(text => {
        setInputWidth(text.inputEl);
        text
          .setPlaceholder('Margin top')
          .setValue(this.config['marginTop'] as string)
          .onChange(value => {
            this.config['marginTop'] = value;
            this.schedulePreviewUpdate(350);
          });
      })
      .addText(text => {
        setInputWidth(text.inputEl);
        text
          .setPlaceholder('Margin bottom')
          .setValue(this.config['marginBottom'] as string)
          .onChange(value => {
            this.config['marginBottom'] = value;
            this.schedulePreviewUpdate(350);
          });
      });
    topEl.settingEl.hidden = this.config['marginType'] !== '3';
    const btmEl = new Setting(contentEl)
      .setName('Left/right')
      .addText(text => {
        setInputWidth(text.inputEl);
        text
          .setPlaceholder('Margin left')
          .setValue(this.config['marginLeft'] as string)
          .onChange(value => {
            this.config['marginLeft'] = value;
            this.schedulePreviewUpdate(350);
          });
      })
      .addText(text => {
        setInputWidth(text.inputEl);
        text
          .setPlaceholder('Margin right')
          .setValue(this.config['marginRight'] as string)
          .onChange(value => {
            this.config['marginRight'] = value;
            this.schedulePreviewUpdate(350);
          });
      });
    btmEl.settingEl.hidden = this.config['marginType'] !== '3';

    new Setting(contentEl).setName('Downscale percent').addSlider(slider => {
      slider
        .setLimits(10, 200, 1)
        .setValue(this.config['scale'])
        .onChange(value => {
          this.config['scale'] = value;
          this.schedulePreviewUpdate(250);
        });
    });
    new Setting(contentEl).setName('Landscape').addToggle(toggle =>
      toggle
        .setTooltip('Landscape')
        .setValue(this.config['landscape'])
        .onChange(value => {
          this.config['landscape'] = value;
          this.calcPageSize();
          this.schedulePreviewUpdate(50);
        })
    );

    new Setting(contentEl).setName('Display header').addToggle(toggle =>
      toggle
        .setTooltip('Display header')
        .setValue(this.config['displayHeader'])
        .onChange(value => {
          this.config['displayHeader'] = value;
          this.schedulePreviewUpdate(50);
        })
    );

    new Setting(contentEl).setName('Display footer').addToggle(toggle =>
      toggle
        .setTooltip('Display footer')
        .setValue(this.config['displayFooter'])
        .onChange(value => {
          this.config['displayFooter'] = value;
          this.schedulePreviewUpdate(50);
        })
    );

    new Setting(contentEl).setName('Open after export').addToggle(toggle =>
      toggle
        .setTooltip('Open the exported file after exporting.')
        .setValue(this.config['open'])
        .onChange(value => {
          this.config['open'] = value;
        })
    );

    const snippets = this.cssSnippets();

    if (Object.keys(snippets).length > 0 && this.plugin.settings.enabledCss) {
      new Setting(contentEl).setName('CSS snippets').addDropdown(dropdown => {
        dropdown
          .addOption('0', 'Not select')
          .addOptions(snippets)
          .setValue(this.config['cssSnippet'] as string)
          .onChange((value: string) => {
            void (async () => {
              this.config['cssSnippet'] = value;
              await this.appendWebviews(this.previewDiv, false);
            })();
          });
      });
    }
  }

  onClose() {
    this.isModalOpen = false;
    this.previewRenderSeq++;
    if (this.previewDebounceTimer !== null) {
      window.clearTimeout(this.previewDebounceTimer);
      this.previewDebounceTimer = null;
    }
    void this.destroyActivePdfDocs();
    const { contentEl } = this;
    contentEl.empty();
    if (this.svelte) {
      this.svelte.destroy();
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  cssSnippets(): Record<string, string> {
    const customApp = this.app as unknown as CustomCssApp;
    const { snippets, enabledSnippets } = customApp.customCss ?? {};
    if (!snippets || !enabledSnippets) return {};
    const entries = snippets
      .filter((item: string) => !enabledSnippets.has(item))
      .map((name: string): [string, string] => {
        const vaultRelativePath = normalizePath(`${this.app.vault.configDir}/snippets/${name}.css`);
        return [vaultRelativePath, name];
      });
    return Object.fromEntries(entries);
  }
}
