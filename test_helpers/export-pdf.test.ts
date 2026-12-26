jest.mock('p-limit', () => ({
  __esModule: true,
  default:
    () =>
    <T>(fn: () => T) =>
      fn()
}));

import { loadPdfJs, TFile } from 'obsidian';
import { getHeadingTree, modifyDest, fixAnchors } from '../src/features/export-pdf/utils';
import { buildPrintOptions } from '../src/features/export-pdf/pdf';
import { ExportConfigModal } from '../src/ui/export-pdf/modal';
import type LatexReferencer from '../src/main';

function setBodyContent(doc: Document, html: string) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  doc.body.replaceChildren(...Array.from(parsed.body.childNodes));
}

describe('Export PDF Subsystem Unit Tests', () => {
  let doc: Document;

  beforeEach(() => {
    doc = document.implementation.createHTMLDocument('test');
  });

  describe('modifyDest', () => {
    test('creates destination anchors for headings', () => {
      setBodyContent(
        doc,
        `
        <h1 id="intro">Introduction</h1>
        <h2 id="methods">Methods</h2>
      `
      );
      const destMap = modifyDest(doc);

      expect(destMap.get('intro')).toBe('h1-0');
      expect(destMap.get('methods')).toBe('h2-1');

      const h1Anchor = doc.querySelector('h1 a.md-print-anchor');
      expect(h1Anchor).not.toBeNull();
      expect(h1Anchor?.getAttribute('href')).toBe('af://h1-0');
    });

    test('DOES NOT insert HTML anchor tags inside SVG elements (preserves TikZ / Math SVG structure)', () => {
      setBodyContent(
        doc,
        `
        <div id="equation-block">
          <svg id="tikz-svg-root" width="100" height="100">
            <g id="tikz-node-1" class="tikz-element">
              <path id="path-1" d="M 0 0 L 10 10" />
            </g>
          </svg>
        </div>
      `
      );

      const destMap = modifyDest(doc);

      // The outer block receives an anchor
      expect(destMap.get('equation-block')).toBeDefined();
      expect(doc.querySelector('#equation-block > a.md-print-anchor')).not.toBeNull();

      // SVG elements inside must NOT have a.md-print-anchor inserted inside them
      expect(doc.querySelector('svg a.md-print-anchor')).toBeNull();
      expect(doc.querySelector('g a.md-print-anchor')).toBeNull();
      expect(doc.querySelector('path a.md-print-anchor')).toBeNull();
    });
  });

  describe('getHeadingTree', () => {
    test('correctly builds heading tree hierarchy', () => {
      setBodyContent(
        doc,
        `
        <h1><a class="md-print-anchor" href="af://h1-0"></a>Title</h1>
        <h2><a class="md-print-anchor" href="af://h2-1"></a>Section 1</h2>
        <h3><a class="md-print-anchor" href="af://h3-2"></a>Subsection 1.1</h3>
      `
      );

      const root = getHeadingTree(doc);
      expect(root.children.length).toBe(1);
      expect(root.children[0].title).toBe('Title');
      expect(root.children[0].children[0].title).toBe('Section 1');
      expect(root.children[0].children[0].children[0].title).toBe('Subsection 1.1');
    });
  });

  describe('fixAnchors', () => {
    test('resolves internal links within current document', () => {
      setBodyContent(
        doc,
        `
        <h1 id="sec1">Section 1</h1>
        <a class="internal-link" data-href="#sec1">Link to Sec 1</a>
      `
      );
      const dest = modifyDest(doc);
      fixAnchors(doc, dest, 'test');

      const link = doc.querySelector('a.internal-link') as HTMLAnchorElement;
      expect(link.href).toContain('an://h1-0');
    });

    test('resolves inter-file links in merged PDF export', () => {
      setBodyContent(
        doc,
        `
        <a class="internal-link" data-href="OtherNote#sec2">Link to Other Note Section 2</a>
      `
      );
      const dest = new Map<string, string>();
      dest.set('OtherNote#sec2', 'h2-5');

      fixAnchors(doc, dest, 'MainNote');

      const link = doc.querySelector('a.internal-link') as HTMLAnchorElement;
      expect(link.href).toContain('an://h2-5');
    });
  });

  describe('buildPrintOptions', () => {
    test('builds standard and custom print options accurately', () => {
      const stdOpts = buildPrintOptions({
        pageSize: 'A4',
        marginType: '1',
        open: true,
        landscape: true,
        scale: 80,
        showTitle: true,
        displayHeader: true,
        displayFooter: false,
        headerTemplate: '<div>Header</div>',
        footerTemplate: '<div>Footer</div>'
      });

      expect(stdOpts.pageSize).toBe('A4');
      expect(stdOpts.landscape).toBe(true);
      expect(stdOpts.scale).toBeCloseTo(0.8);
      expect(stdOpts.displayHeaderFooter).toBe(true);
      expect(stdOpts.headerTemplate).toBe('<div>Header</div>');
      expect(stdOpts.footerTemplate).toBe('<span></span>');
      expect(stdOpts.margins).toEqual({ marginType: 'default' });

      const customOpts = buildPrintOptions({
        pageSize: 'Custom',
        pageWidth: '254',
        pageHeight: '508',
        marginType: '3',
        marginTop: '25.4',
        marginBottom: '12.7',
        marginLeft: '0',
        marginRight: '25.4',
        open: false,
        landscape: false,
        scale: 300, // out of range -> falls back to 100%
        showTitle: false,
        displayHeader: false,
        displayFooter: false
      });

      expect(customOpts.pageSize).toEqual({ width: 10, height: 20 });
      expect(customOpts.scale).toBe(1);
      expect(customOpts.margins).toEqual({
        marginType: 'custom',
        top: 1,
        bottom: 0.5,
        left: 0,
        right: 1
      });
    });
  });

  describe('ExportConfigModal multi-page PDF preview', () => {
    test('renders all pages (Page 1 through Page N) into scrollable preview cards', async () => {
      // Polyfill Obsidian's DOM helper methods used by modal preview rendering
      const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
      if (!proto.empty) {
        proto.empty = function (this: HTMLElement) {
          this.innerHTML = '';
        };
      }
      if (!proto.createDiv) {
        proto.createDiv = function (
          this: HTMLElement,
          opts?: { cls?: string; text?: string; attr?: Record<string, string> }
        ) {
          const div = this.ownerDocument.createElement('div');
          if (opts?.cls) div.className = opts.cls;
          if (opts?.text) div.textContent = opts.text;
          if (opts?.attr) {
            for (const [k, v] of Object.entries(opts.attr)) {
              div.setAttribute(k, v);
            }
          }
          this.appendChild(div);
          return div;
        };
      }
      if (!proto.createEl) {
        proto.createEl = function (
          this: HTMLElement,
          tag: string,
          opts?: { cls?: string; text?: string }
        ) {
          const el = this.ownerDocument.createElement(tag);
          if (opts?.cls) el.className = opts.cls;
          if (opts?.text) el.textContent = opts.text;
          this.appendChild(el);
          return el;
        };
      }

      const getContextSpy = jest
        .spyOn(HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue({} as unknown as CanvasRenderingContext2D);

      const renderMock = jest.fn().mockReturnValue({ promise: Promise.resolve() });
      const destroyMock = jest.fn().mockResolvedValue(undefined);
      const getPageMock = jest.fn().mockImplementation(async (_pageNumber: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 595 * scale,
          height: 842 * scale
        }),
        render: renderMock
      }));

      (loadPdfJs as jest.Mock).mockResolvedValue({
        getDocument: jest.fn().mockReturnValue({
          promise: Promise.resolve({
            numPages: 3,
            getPage: getPageMock,
            destroy: destroyMock
          })
        })
      });

      const dummyFile = new TFile();
      dummyFile.name = 'MultipageNote.md';

      const mockPlugin = {
        app: {},
        settings: {
          showTitle: true,
          displayHeader: true,
          displayFooter: true,
          headerTemplate: '<div>Header</div>',
          footerTemplate: '<div>Footer</div>'
        }
      } as unknown as LatexReferencer;

      const modal = new ExportConfigModal(mockPlugin, dummyFile);
      (modal as unknown as { isModalOpen: boolean }).isModalOpen = true;
      modal.previewDiv = document.createElement('div');
      modal.webviewHostEl = document.createElement('div');
      modal.docs = [{ doc, frontMatter: {}, file: dummyFile }];

      const printToPDFMock = jest.fn().mockResolvedValue(new Uint8Array([37, 80, 68, 70]).buffer);
      const fakeWebview = document.createElement('div') as unknown as HTMLIFrameElement & {
        executeJavaScript(script: string): Promise<[number, number]>;
        insertCSS(css: string): Promise<void>;
        openDevTools(): void;
        printToPDF(options: Record<string, unknown>): Promise<ArrayBuffer>;
      };
      fakeWebview.printToPDF = printToPDFMock;
      modal.webviews = [fakeWebview];

      await modal.renderPdfPreview();

      expect(printToPDFMock).toHaveBeenCalledTimes(1);
      expect(getPageMock).toHaveBeenCalledTimes(3);
      expect(renderMock).toHaveBeenCalledTimes(3);
      expect(getPageMock).toHaveBeenNthCalledWith(1, 1);
      expect(getPageMock).toHaveBeenNthCalledWith(2, 2);
      expect(getPageMock).toHaveBeenNthCalledWith(3, 3);

      const pageCards = modal.previewDiv.querySelectorAll('.pdf-page-card');
      expect(pageCards.length).toBe(3);

      const canvases = modal.previewDiv.querySelectorAll('canvas.pdf-page-canvas');
      expect(canvases.length).toBe(3);

      const footers = Array.from(modal.previewDiv.querySelectorAll('.pdf-page-footer')).map(
        f => f.textContent
      );
      expect(footers).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3']);

      modal.onClose();
      expect(destroyMock).toHaveBeenCalledTimes(1);
      getContextSpy.mockRestore();
    });

    test('makeWebviewJs safely JSON-encodes malicious title containing backticks and template interpolation', () => {
      const dummyFile = new TFile();
      dummyFile.name = 'SafeTitle.md';
      const mockPlugin = { app: {}, settings: {} } as unknown as LatexReferencer;
      const modal = new ExportConfigModal(mockPlugin, dummyFile);
      const evilDoc = document.implementation.createHTMLDocument(
        'Evil ` + process.exit(1) + `${alert(1)}'
      );
      const js = modal.makeWebviewJs(evilDoc);
      expect(js).toContain(
        `document.title = ${JSON.stringify('Evil ` + process.exit(1) + `${alert(1)}')};`
      );
    });
  });
});
