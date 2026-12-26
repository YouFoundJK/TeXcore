import { normalizePath } from 'obsidian';
import { showNotice } from 'utils/obsidian';
import { getAllWorkspaceWindows } from 'utils/cm-utils';
import type LatexReferencer from '../../main';
import { TikzJaxLoader } from './tikzjax/loader';

const BLACK_VALUES = new Set([
  'black',
  '#000',
  '#000000',
  'rgb(0,0,0)',
  'rgb(0, 0, 0)',
  'rgb(0%,0%,0%)',
  'rgb(0%, 0%, 0%)'
]);

const WHITE_VALUES = new Set([
  'white',
  '#fff',
  '#ffffff',
  'rgb(255,255,255)',
  'rgb(255, 255, 255)',
  'rgb(100%,100%,100%)',
  'rgb(100%, 100%, 100%)'
]);

export class TikzRenderer {
  private loader: TikzJaxLoader;
  private tikzjaxCss = '';
  public isLoaded = false;

  private renderCache = new Map<string, SVGElement>();
  private hooksRegistered = false;

  constructor(public plugin: LatexReferencer) {
    this.loader = new TikzJaxLoader(this.plugin);
  }

  public clearCache(): void {
    this.renderCache.clear();
  }

  async onLoad(): Promise<void> {
    if (!this.plugin.settings.enableTikzjax) {
      return;
    }

    try {
      if (!this.hooksRegistered) {
        this.hooksRegistered = true;
        this.plugin.app.workspace.onLayoutReady(() => {
          this.injectCssAllWindows();
          this.plugin.registerEvent(
            this.plugin.app.workspace.on('window-open', (_win, winObj) => {
              if (this.isLoaded) {
                this.injectCss(winObj.document);
              }
            })
          );
        });
        this.registerCodeBlockProcessor();
      } else {
        this.injectCssAllWindows();
      }

      this.isLoaded = true;
    } catch (error) {
      console.error('Latex Referencer: Failed to initialize TikZJax rendering', error);
      showNotice('Failed to initialize TikZJax diagram rendering.');
    }
  }

  onUnload(): void {
    this.loader.dispose();
    this.renderCache.clear();
    this.removeCssAllWindows();
    this.isLoaded = false;
  }

  public async render(source: string): Promise<SVGElement> {
    const code = this.tidyTikzSource(source);

    const cached = this.renderCache.get(code);
    if (cached) {
      return cached.cloneNode(true) as SVGElement;
    }

    if (!this.tikzjaxCss) {
      const adapter = this.plugin.app.vault.adapter;
      const pluginDir = this.plugin.manifest.dir;
      if (pluginDir) {
        const cssPath = normalizePath(`${pluginDir}/tikzjax-assets/tikzjax.css`);
        if (await adapter.exists(cssPath)) {
          this.tikzjaxCss = await adapter.read(cssPath);
        } else {
          const cssData = await this.loader.loadAssetString('tikzjax.css');
          if (cssData) {
            this.tikzjaxCss = cssData;
          }
        }

        if (this.tikzjaxCss) {
          this.injectCssAllWindows();
        }
      }
    }

    const svg = await this.loader.render(code);
    this.postProcessSvg(svg);

    if (this.renderCache.size >= 50) {
      const oldestKey = this.renderCache.keys().next().value;
      if (oldestKey) {
        this.renderCache.delete(oldestKey);
      }
    }

    this.renderCache.set(code, svg.cloneNode(true) as SVGElement);
    return svg;
  }

  private injectCss(doc: Document): void {
    if (doc.getElementById('tikzjax-css')) return;
    if (this.tikzjaxCss) {
      const style = doc.createElement('style');
      style.id = 'tikzjax-css';
      style.textContent = this.tikzjaxCss;
      doc.head.appendChild(style);
    }
  }

  private removeCss(doc: Document): void {
    doc.getElementById('tikzjax-css')?.remove();
  }

  private injectCssAllWindows(): void {
    for (const win of getAllWorkspaceWindows(this.plugin.app)) {
      this.injectCss(win.document);
    }
  }

  private removeCssAllWindows(): void {
    for (const win of getAllWorkspaceWindows(this.plugin.app)) {
      this.removeCss(win.document);
    }
  }

  private postProcessSvg(svg: SVGElement): void {
    if (!this.plugin.settings.invertColorsInDarkMode) return;

    const elements = svg.querySelectorAll('[stroke], [fill], text');
    elements.forEach(el => {
      const stroke = el.getAttribute('stroke')?.trim().toLowerCase();
      if (stroke && BLACK_VALUES.has(stroke)) {
        el.setAttribute('stroke', 'currentColor');
      }

      const fill = el.getAttribute('fill')?.trim().toLowerCase();
      if (fill && BLACK_VALUES.has(fill)) {
        el.setAttribute('fill', 'currentColor');
      } else if (fill && WHITE_VALUES.has(fill)) {
        el.setAttribute('fill', 'var(--background-primary)');
      } else if (el.tagName.toLowerCase() === 'text' && !fill) {
        el.setAttribute('fill', 'currentColor');
      }
    });
  }

  private tidyTikzSource(tikzSource: string): string {
    const normalized = tikzSource.replaceAll('&nbsp;', '');
    const lines = normalized.split(/\r?\n/).map(line => line.trim());
    let cleaned = lines.join('\n').trim();

    if (
      (cleaned.includes('Triangle') ||
        cleaned.includes('stealth') ||
        cleaned.includes('-{') ||
        cleaned.includes('}->')) &&
      !cleaned.includes('arrows.meta')
    ) {
      cleaned = `\\usetikzlibrary{arrows.meta}\n${cleaned}`;
    }

    if (
      (cleaned.includes('brace') || cleaned.includes('decorations.pathreplacing')) &&
      !cleaned.includes('decorations.pathreplacing')
    ) {
      cleaned = `\\usetikzlibrary{decorations.pathreplacing}\n${cleaned}`;
    }

    if (
      (cleaned.includes('crosses') ||
        cleaned.includes('decorate') ||
        cleaned.includes('coil') ||
        cleaned.includes('zigzag') ||
        cleaned.includes('snake') ||
        cleaned.includes('decorations.pathmorphing') ||
        cleaned.includes('decorations.shapes')) &&
      !cleaned.includes('decorations.pathmorphing')
    ) {
      cleaned = `\\usetikzlibrary{decorations.pathmorphing,decorations.shapes}\n${cleaned}`;
    }

    if (
      (cleaned.includes('pattern=') || cleaned.includes('patterns')) &&
      !cleaned.includes('usetikzlibrary{patterns') &&
      !cleaned.includes(',patterns')
    ) {
      cleaned = `\\usetikzlibrary{patterns}\n${cleaned}`;
    }

    if (
      cleaned.includes('state') &&
      (cleaned.includes('initial') || cleaned.includes('accepting')) &&
      !cleaned.includes('automata')
    ) {
      cleaned = `\\usetikzlibrary{automata}\n${cleaned}`;
    }

    if (
      (cleaned.includes('and gate US') ||
        cleaned.includes('or gate US') ||
        cleaned.includes('not gate US') ||
        cleaned.includes('nand gate US') ||
        cleaned.includes('nor gate US') ||
        cleaned.includes('xor gate US') ||
        cleaned.includes('xnor gate US')) &&
      !cleaned.includes('circuits.logic.US')
    ) {
      cleaned = `\\usetikzlibrary{circuits.logic.US}\n${cleaned}`;
    }

    if (
      (cleaned.includes('diamond') ||
        cleaned.includes('trapezium') ||
        cleaned.includes('cylinder')) &&
      !cleaned.includes('shapes.geometric')
    ) {
      cleaned = `\\usetikzlibrary{shapes.geometric}\n${cleaned}`;
    }

    if (cleaned.includes('cloud') && !cleaned.includes('shapes.symbols')) {
      cleaned = `\\usetikzlibrary{shapes.symbols}\n${cleaned}`;
    }

    return cleaned;
  }

  private registerCodeBlockProcessor(): void {
    this.plugin.registerMarkdownCodeBlockProcessor('tikz', (source, el, ctx) => {
      el.empty();

      if (!this.plugin.settings.enableTikzjax) {
        const pre = el.createEl('pre');
        const code = pre.createEl('code');
        code.textContent = source;
        return;
      }

      const container = el.createDiv({ cls: 'block-language-tikz' });
      container.createDiv({ text: 'Rendering TikZ diagram...' });

      const promise = this.render(source)
        .then(svg => {
          container.empty();
          container.appendChild(svg);
        })
        .catch((err: unknown) => {
          container.empty();
          const errorEl = container.createDiv({ cls: 'tikzjax-error' });
          const msg = err instanceof Error ? err.message : String(err);
          errorEl.textContent = `TikZJax error: ${msg}`;
        });

      const postCtx = ctx as typeof ctx & { promises?: Promise<unknown>[] };
      if (postCtx && Array.isArray(postCtx.promises)) {
        postCtx.promises.push(promise);
      }
    });
  }
}
