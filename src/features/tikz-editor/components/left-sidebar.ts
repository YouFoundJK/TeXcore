import { setIcon } from 'obsidian';
import {
  type ComponentTemplate,
  type EditorTool,
  type LineStyleType,
  type TikzEditorContext
} from '../types';
import { AssetsManager } from '../assets-manager';
import { WIRE_STYLE_OPTIONS } from '../constants';

export class LeftSidebar {
  private activeLibraryTab: 'basic' | 'all' = 'basic';

  constructor(
    private context: TikzEditorContext,
    private containerEl: HTMLElement
  ) {}

  public render(): void {
    this.containerEl.empty();

    // 1. Primary Drawing Toolbar
    const toolbar = this.containerEl.createDiv({ cls: 'toolbar' });

    const addToolBtn = (tool: EditorTool, label: string, iconName: string) => {
      const btn = toolbar.createEl('button', { cls: 'tool-btn', title: label });
      setIcon(btn, iconName);
      if (this.context.getActiveTool() === tool) btn.addClass('active');
      btn.onclick = () => this.context.handleSelectTool(tool);
    };

    addToolBtn('select', 'Select / move [V]', 'mouse-pointer-2');

    const wireBtn = toolbar.createEl('button', { cls: 'tool-btn', title: 'Wire [w]' });
    wireBtn.createDiv({ cls: 'wire-icon' });
    if (this.context.getActiveTool() === 'wire') wireBtn.addClass('active');
    wireBtn.onclick = () => this.context.handleSelectTool('wire');

    addToolBtn('polyline', 'Polyline / polygon [P]', 'pentagon');
    addToolBtn('curve', 'Curved wire [C]', 'spline');
    addToolBtn('rect', 'Rectangle [R]', 'square');
    addToolBtn('circle', 'Circle [O]', 'circle');
    addToolBtn('text', 'Text [T]', 'type');
    addToolBtn('erase', 'Eraser [E]', 'eraser');

    // 1b. Snapping bar (clean dedicated compact row)
    const snapBar = this.containerEl.createDiv({ cls: 'snap-toolbar' });
    snapBar.createSpan({ cls: 'snap-label', text: 'Snap' });
    const activeSnap = this.context.getSnappingMode();

    const addSnapBtn = (
      mode: 'grid' | 'half' | 'quarter' | 'none',
      text: string,
      title: string
    ) => {
      const btn = snapBar.createEl('button', {
        cls: `snap-btn${activeSnap === mode ? ' active' : ''}`,
        text,
        title
      });
      btn.onclick = () => this.context.setSnappingMode(mode);
    };

    addSnapBtn('grid', '1', 'Snap to full grid [G]');
    addSnapBtn('half', '.5', 'Snap to half grid [H]');
    addSnapBtn('quarter', '.25', 'Snap to quarter grid [Q]');
    addSnapBtn('none', 'Free', 'Unsnapped (free movement) [U]');

    // 2. Search
    const searchBox = this.containerEl.createDiv({ cls: 'search-box' });
    const searchIconSpan = searchBox.createSpan({ cls: 'search-icon' });
    setIcon(searchIconSpan, 'search');
    const searchInput = searchBox.createEl('input', {
      type: 'text',
      placeholder: 'Search for component...'
    });
    searchInput.value = this.context.getSearchQuery();
    searchInput.oninput = () => {
      this.context.setSearchQuery(searchInput.value);
      this.renderLibraryList();
    };

    // 2.5 Library Tabs
    const tabsContainer = this.containerEl.createDiv({ cls: 'library-tabs' });
    const basicTabBtn = tabsContainer.createEl('button', {
      cls: `tab-btn${this.activeLibraryTab === 'basic' ? ' active' : ''}`,
      text: 'Basic'
    });
    const allTabBtn = tabsContainer.createEl('button', {
      cls: `tab-btn${this.activeLibraryTab === 'all' ? ' active' : ''}`,
      text: 'All'
    });

    basicTabBtn.onclick = () => {
      if (this.activeLibraryTab === 'basic') return;
      this.activeLibraryTab = 'basic';
      basicTabBtn.addClass('active');
      allTabBtn.removeClass('active');
      this.renderLibraryList();
    };

    allTabBtn.onclick = () => {
      if (this.activeLibraryTab === 'all') return;
      this.activeLibraryTab = 'all';
      allTabBtn.addClass('active');
      basicTabBtn.removeClass('active');
      this.renderLibraryList();
    };

    // 3. Component Library List Container
    this.containerEl.createDiv({ cls: 'library' });
    this.renderLibraryList();

    // 4. Packages Footer
    const pkgSection = this.containerEl.createDiv({ cls: 'packages-section' });
    const pkgHeader = pkgSection.createDiv({ cls: 'packages-header' });
    const pkgTitle = pkgHeader.createDiv({ cls: 'title' });
    const pkgTitleSpan = pkgTitle.createSpan();
    setIcon(pkgTitleSpan, 'package');
    pkgTitle.createSpan({ text: ' Packages' });

    const addPkgBtn = pkgHeader.createEl('button', {
      cls: 'add-pkg-btn',
      title: 'Manage packages'
    });
    setIcon(addPkgBtn, 'plus');
    addPkgBtn.onclick = () => this.context.togglePackageManager();

    if (this.context.isShowPackageManager()) {
      const popover = pkgSection.createDiv({ cls: 'pkg-manager' });
      const popHeader = popover.createDiv({ cls: 'pkg-manager-header' });
      popHeader.createSpan({ text: 'Manage packages' });

      const closePopover = popHeader.createEl('button', { cls: 'close-btn' });
      closePopover.textContent = '×';
      closePopover.onclick = () => this.context.togglePackageManager();

      const pkgList = popover.createDiv({ cls: 'pkg-list' });
      this.context.getPackages().forEach(pkg => {
        const item = pkgList.createDiv({ cls: 'pkg-item' });
        const info = item.createDiv({ cls: 'pkg-info' });
        info.createDiv({ cls: 'pkg-name', text: pkg.displayName });
        info.createDiv({ cls: 'pkg-status', text: pkg.installed ? 'Installed' : 'Available' });

        const actions = item.createDiv({ cls: 'pkg-actions' });
        if (pkg.installed) {
          const btn = actions.createEl('button', { cls: 'pkg-btn uninstall', text: 'Remove' });
          btn.onclick = () => void this.context.handleUninstallPackage(pkg.name);
        } else if (this.context.getInstallingPackage() === pkg.name) {
          const btn = actions.createEl('button', { cls: 'pkg-btn loading' });
          btn.disabled = true;
          const spinSpan = btn.createSpan({ cls: 'spin' });
          setIcon(spinSpan, 'loader');
        } else {
          const btn = actions.createEl('button', { cls: 'pkg-btn install', text: 'Install' });
          btn.onclick = () => void this.context.handleInstallPackage(pkg.name);
        }
      });
    }
  }

  private renderLibraryList(): void {
    const libraryContainer = this.containerEl.querySelector('.library') as HTMLElement;
    if (!libraryContainer) return;
    libraryContainer.empty();

    const core = AssetsManager.getCoreComponents();
    const installedExtra = this.context
      .getPackages()
      .filter(p => p.installed)
      .flatMap(p => p.components);
    const all = [...core, ...installedExtra];

    const pinnedComponents = this.context.getPinnedComponents();
    const coreBasic = core.filter(c => c.category === 'Basic');
    const pinned = all.filter(
      c => pinnedComponents.includes(c.name) && !coreBasic.some(bc => bc.name === c.name)
    );

    const searchQuery = this.context.getSearchQuery().trim().toLowerCase();
    const categoriesMap = new Map<string, ComponentTemplate[]>();

    if (this.activeLibraryTab === 'basic') {
      const source = searchQuery ? all : [...coreBasic, ...pinned];
      const filtered = searchQuery
        ? source.filter(
            c =>
              c.name.toLowerCase().includes(searchQuery) ||
              c.category.toLowerCase().includes(searchQuery)
          )
        : source;

      if (filtered.length > 0) {
        categoriesMap.set('Basic', filtered);
      }
    } else {
      const filteredAll = searchQuery
        ? all.filter(
            c =>
              c.name.toLowerCase().includes(searchQuery) ||
              c.category.toLowerCase().includes(searchQuery)
          )
        : all;

      filteredAll.forEach(c => {
        const category = c.category || 'Basic';
        const list = categoriesMap.get(category) ?? [];
        if (!list.some(item => item.name === c.name)) {
          list.push(c);
          categoriesMap.set(category, list);
        }
      });
    }

    if (categoriesMap.size === 0) {
      libraryContainer.createDiv({
        cls: 'empty-library',
        text: 'No components found. Try installing packages.'
      });
      return;
    }

    categoriesMap.forEach((comps, category) => {
      const section = libraryContainer.createDiv({ cls: 'category-section' });
      section.createDiv({ cls: 'category-header', text: category });

      const grid = section.createDiv({ cls: 'grid' });
      comps.forEach(comp => {
        const isActive = this.context.getActiveTemplate()?.name === comp.name;
        const card = grid.createDiv({
          cls: `comp-card${isActive ? ' active-template' : ''}`,
          attr: { role: 'button', tabindex: '0', title: `Click to select ${comp.name}` }
        });

        // Pin button for any non-Basic component (visible on hover or when pinned)
        if (!coreBasic.some(bc => bc.name === comp.name)) {
          const isPinned = pinnedComponents.includes(comp.name);
          const pinBtn = card.createEl('button', {
            cls: `pin-btn${isPinned ? ' pinned' : ''}`,
            title: isPinned ? 'Unpin from Basic' : 'Pin to Basic'
          });
          setIcon(pinBtn, 'pin');
          pinBtn.onclick = e => {
            e.stopPropagation();
            if (isPinned) {
              this.context.setPinnedComponents(pinnedComponents.filter(n => n !== comp.name));
            } else {
              this.context.setPinnedComponents([...pinnedComponents, comp.name]);
            }
            this.context.renderLeftSidebar();
          };
        }

        const isWire = comp.name === 'Wire';
        const svgMarkup = isWire
          ? AssetsManager.getWireSvgMarkup(this.context.getActiveWireStyle())
          : comp.svgMarkup;

        const svgContainer = card.createDiv({ cls: 'svg-container' });
        const parser = new DOMParser();
        const doc = parser.parseFromString(svgMarkup, 'text/html');
        const svgNode = doc.querySelector('svg');
        if (svgNode) {
          svgContainer.appendChild(activeDocument.importNode(svgNode, true));
        }
        card.createSpan({ cls: 'comp-label', text: comp.name });

        if (isWire) {
          const styleSelect = card.createEl('select', { cls: 'comp-style-select' });
          styleSelect.title = 'Select wire style';
          const activeWireStyle = this.context.getActiveWireStyle();
          WIRE_STYLE_OPTIONS.forEach(s => {
            const opt = styleSelect.createEl('option', { value: s.value, text: s.label });
            if (activeWireStyle === s.value) opt.selected = true;
          });
          styleSelect.onclick = e => e.stopPropagation();
          styleSelect.onchange = e => {
            e.stopPropagation();
            const val = styleSelect.value as LineStyleType;
            this.context.setActiveWireStyle(val);
            this.context.handleSelectTool('wire');
            this.render();
          };
        }

        card.onclick = () => this.context.handleSelectTemplate(comp);
        card.onkeydown = e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.context.handleSelectTemplate(comp);
          }
        };
      });
    });

    // Quick-install hints for uninstalled packages inside All tab
    if (this.activeLibraryTab === 'all' && !searchQuery) {
      const uninstalled = this.context.getPackages().filter(p => !p.installed);
      if (uninstalled.length > 0) {
        const moreSection = libraryContainer.createDiv({ cls: 'category-section' });
        moreSection.createDiv({ cls: 'category-header', text: 'More packages' });
        uninstalled.forEach(pkg => {
          const row = moreSection.createDiv({ cls: 'pkg-item' });
          row.createDiv({ cls: 'pkg-name', text: pkg.displayName });
          const btn = row.createEl('button', { cls: 'pkg-btn install', text: 'Enable' });
          btn.onclick = () => void this.context.handleInstallPackage(pkg.name);
        });
      }
    }
  }

  public updateToolbarClasses(): void {
    const toolbar = this.containerEl.querySelector('.toolbar');
    if (!toolbar) return;
    toolbar.querySelectorAll('.tool-btn').forEach(btn => btn.removeClass('active'));

    const activeTool = this.context.getActiveTool();
    const map: Record<EditorTool, string> = {
      select: 'button[title^="Select"]',
      wire: 'button[title^="Wire"]',
      polyline: 'button[title^="Polyline"]',
      curve: 'button[title^="Curved wire"]',
      rect: 'button[title^="Rectangle"]',
      circle: 'button[title^="Circle"]',
      text: 'button[title^="Text"]',
      erase: 'button[title^="Eraser"]'
    };
    const btn = toolbar.querySelector(map[activeTool]);
    if (btn) btn.addClass('active');
  }
}
