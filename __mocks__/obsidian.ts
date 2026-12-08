import { StateField } from '@codemirror/state';

if (typeof window !== 'undefined' && !('require' in window)) {
  (window as unknown as { require: unknown }).require = require;
}

const toForwardSlashes = (value: string): string => value.replace(/\\/g, '/');
const joinPath = (...parts: string[]): string => {
  const normalizedParts = parts.map(toForwardSlashes).filter(part => part !== '' && part !== '.');
  const joined = normalizedParts.join('/').replace(/\/+/g, '/');
  return joined === '' ? '.' : joined;
};
const extname = (fileName: string): string => {
  const base = toForwardSlashes(fileName).split('/').pop() || '';
  const dotIndex = base.lastIndexOf('.');
  return dotIndex >= 0 ? base.slice(dotIndex) : '';
};
const basename = (fileName: string, ext?: string): string => {
  const base = toForwardSlashes(fileName).split('/').pop() || '';
  if (ext && base.endsWith(ext)) {
    return base.slice(0, -ext.length);
  }
  return base;
};

/** Basic obsidian abstraction for any file or folder in a vault. */
export abstract class TAbstractFile {
  /**
   * @public
   */
  get path(): string {
    const parentPath = this.parent?.path || '';
    const path = joinPath(parentPath, this.name);
    if (path.startsWith('/') && path.length > 1) {
      return path.slice(1);
    } else {
      return path;
    }
  }
  /**
   * @public
   */
  name: string = '';
  /**
   * @public
   */
  parent: TFolder | null = null;
}

/** A regular file in the vault. */
export class TFile extends TAbstractFile {
  get basename(): string {
    return basename(this.name, extname(this.name));
  }

  get extension(): string {
    const ext = extname(this.name);
    if (ext.startsWith('.')) {
      return ext.slice(1);
    } else {
      return ext;
    }
  }
}

/** A folder in the vault. */
export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];

  isRoot(): boolean {
    return this.path === '/';
  }
}

export function parseYaml(yaml: string): Record<string, string> | null {
  const trimmed = yaml.trim();
  const cleanLine = trimmed.startsWith('- ') ? trimmed.slice(2) : trimmed;
  const [k, ...v] = cleanLine.split(':');
  if (!k || v.length === 0) {
    return null;
  }
  return Object.fromEntries([[k.trim(), v.join(':').trim()]]);
}

export class Notice {
  static notices: string[] = [];

  constructor(message: string) {
    Notice.notices.push(message);
  }
}

export function normalizePath(path: string): string {
  return toForwardSlashes(path).replace(/\/+/g, '/');
}

export async function requestUrl(_url: string): Promise<{ text: string }> {
  await Promise.resolve();
  return { text: '{}' };
}

export const getLanguage = jest.fn().mockReturnValue('en');

export const editorInfoField = StateField.define<unknown>({
  create: () => null,
  update: (val: unknown) => val
});

export const editorLivePreviewField = StateField.define<boolean>({
  create: () => true,
  update: (val: boolean) => val
});

export const loadPdfJs = jest.fn();

export class MenuItem {
  title = '';
  icon = '';
  section = '';
  clickHandler: (() => unknown) | null = null;

  setTitle(title: string): this {
    this.title = title;
    return this;
  }
  setIcon(icon: string): this {
    this.icon = icon;
    return this;
  }
  setSection(section: string): this {
    this.section = section;
    return this;
  }
  onClick(cb: () => unknown): this {
    this.clickHandler = cb;
    return this;
  }
}

export class Menu {
  items: MenuItem[] = [];
  separators = 0;

  addItem(cb: (item: MenuItem) => unknown): this {
    const item = new MenuItem();
    cb(item);
    this.items.push(item);
    return this;
  }
  addSeparator(): this {
    this.separators++;
    return this;
  }
  showAtMouseEvent(_evt: MouseEvent): this {
    return this;
  }
}

export class Component {
  load(): void {}
  unload(): void {}
  addChild<T extends Component>(component: T): T {
    return component;
  }
}
export class MarkdownRenderChild extends Component {
  constructor(public containerEl?: HTMLElement) {
    super();
  }
}
export class MarkdownView {
  file: TFile | null = null;
  containerEl: HTMLElement =
    typeof document !== 'undefined' ? document.createElement('div') : ({} as HTMLElement);
  editor: unknown = {};
}
export class MarkdownRenderer {
  static async render(
    _app: unknown,
    markdown: string,
    el: HTMLElement,
    _sourcePath: string,
    _component: Component
  ): Promise<void> {
    const p = el.ownerDocument.createElement('p');
    p.textContent = markdown;
    el.appendChild(p);
  }
  static async postProcess(): Promise<void> {}
}
export class Modal {
  contentEl: HTMLElement;
  constructor(public app: unknown) {
    this.contentEl = document.createElement('div');
  }
  open() {}
  close() {}
  onOpen() {}
  onClose() {}
}
export class App {}

export class PluginSettingTab {
  containerEl: HTMLElement;
  constructor(
    public app: unknown,
    public plugin: unknown
  ) {
    this.containerEl = document.createElement('div');
  }
}

export class WorkspaceLeaf {}
export class ItemView {
  constructor(public leaf: unknown) {}
}

export class DropdownComponent {
  value: string = '';
  addOptions(options: Record<string, string>): this {
    return this;
  }
  getValue(): string {
    return this.value;
  }
  setValue(value: string): this {
    this.value = value;
    return this;
  }
}

export class Setting {
  constructor(public containerEl: HTMLElement) {}
  setName(name: string): this {
    return this;
  }
  setDesc(desc: unknown): this {
    return this;
  }
  setHeading(): this {
    return this;
  }
  addDropdown(cb: (d: DropdownComponent) => unknown): this {
    cb(new DropdownComponent());
    return this;
  }
  addExtraButton(cb: (b: unknown) => unknown): this {
    const button = {
      setTooltip: () => button,
      setIcon: () => button,
      onClick: (onClickCb: unknown) => {
        return button;
      }
    };
    cb(button);
    return this;
  }
}

export function setIcon(el: HTMLElement, iconId: string): void {}
export const activeDocument = typeof document !== 'undefined' ? document : null;

export function renderMath(source: string, display: boolean): HTMLElement {
  const el =
    typeof document !== 'undefined'
      ? document.createElement(display ? 'div' : 'span')
      : ({} as HTMLElement);
  if (el.className !== undefined) {
    el.className = display ? 'math math-block is-loaded' : 'math math-inline is-loaded';
    el.textContent = source;
  }
  return el;
}

export function finishRenderMath(): Promise<void> {
  return Promise.resolve();
}
