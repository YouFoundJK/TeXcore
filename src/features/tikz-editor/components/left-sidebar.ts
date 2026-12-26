import { setIcon } from 'obsidian';
import { type TikzEditorContext, type ComponentTemplate } from '../types';
import { AssetsManager } from '../assets-manager';

export class LeftSidebar {
  private activeLibraryTab: 'basic' | 'all' = 'basic';

  constructor(
    private context: TikzEditorContext,
    private containerEl: HTMLElement
  ) {}

  public render() {
    this.containerEl.empty();

    // 1. Toolbar
    const toolbar = this.containerEl.createDiv({ cls: 'toolbar' });

    // Helper to add tool button
    const addToolBtn = (
      tool: 'select' | 'wire' | 'text' | 'erase',
      label: string,
      iconName: string
    ) => {
      const btn = toolbar.createEl('button', { cls: 'tool-btn', title: label });
      setIcon(btn, iconName);

      if (this.context.getActiveTool() === tool) btn.addClass('active');
      btn.onclick = () => {
        this.context.handleSelectTool(tool);
      };
    };

    addToolBtn('select', 'Select / Move [V]', 'mouse-pointer-2');

    // Wire button
    const wireBtn = toolbar.createEl('button', { cls: 'tool-btn', title: 'Wire [w]' });

    wireBtn.createDiv({ cls: 'wire-icon' });
    if (this.context.getActiveTool() === 'wire') wireBtn.addClass('active');
    wireBtn.onclick = () => {
      this.context.handleSelectTool('wire');
    };

    addToolBtn('text', 'Text [T]', 'type');
    addToolBtn('erase', 'Eraser [E]', 'eraser');

    toolbar.createDiv({ cls: 'divider' });

    // Snap to grid (Full)
    const snapBtn = toolbar.createEl('button', {
      cls: 'tool-btn',
      title: 'Snap to grid (full) [g]'
    });
    setIcon(snapBtn, 'grid-3x3');

    if (this.context.isSnapToGrid() && !this.context.isHalfGrid()) snapBtn.addClass('active');
    snapBtn.onclick = () => {
      this.context.setSnappingMode('grid');
    };

    // Half grid
    const halfGridBtn = toolbar.createEl('button', {
      cls: 'tool-btn text-toggle',
      title: 'Snap to half grid [h]'
    });
    halfGridBtn.textContent = '.5';
    if (this.context.isSnapToGrid() && this.context.isHalfGrid()) halfGridBtn.addClass('active');
    halfGridBtn.onclick = () => {
      this.context.setSnappingMode('half');
    };

    // Unsnapped / Free movement
    const unsnapBtn = toolbar.createEl('button', {
      cls: 'tool-btn',
      title: 'Unsnapped (free movement) [u]'
    });
    setIcon(unsnapBtn, 'sliders-horizontal');

    if (!this.context.isSnapToGrid()) unsnapBtn.addClass('active');
    unsnapBtn.onclick = () => {
      this.context.setSnappingMode('none');
    };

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
    addPkgBtn.onclick = () => {
      this.context.togglePackageManager();
    };

    // Package popover if active
    if (this.context.isShowPackageManager()) {
      const popover = pkgSection.createDiv({ cls: 'pkg-manager' });
      const popHeader = popover.createDiv({ cls: 'pkg-manager-header' });
      popHeader.createSpan({ text: 'Manage packages' });

      const closePopover = popHeader.createEl('button', { cls: 'close-btn' });

      closePopover.textContent = '×';
      closePopover.onclick = () => {
        this.context.togglePackageManager();
      };

      const pkgList = popover.createDiv({ cls: 'pkg-list' });
      this.context.getPackages().forEach(pkg => {
        const item = pkgList.createDiv({ cls: 'pkg-item' });
        const info = item.createDiv({ cls: 'pkg-info' });
        info.createDiv({ cls: 'pkg-name', text: pkg.displayName });
        info.createDiv({ cls: 'pkg-status', text: pkg.installed ? 'Installed' : 'Available' });

        const actions = item.createDiv({ cls: 'pkg-actions' });
        if (pkg.installed) {
          const btn = actions.createEl('button', { cls: 'pkg-btn uninstall', text: 'Remove' });
          btn.onclick = () => this.context.handleUninstallPackage(pkg.name);
        } else if (this.context.getInstallingPackage() === pkg.name) {
          const btn = actions.createEl('button', { cls: 'pkg-btn loading' });
          btn.disabled = true;
          const spinSpan = btn.createSpan({ cls: 'spin' });
          setIcon(spinSpan, 'loader');
        } else {
          const btn = actions.createEl('button', { cls: 'pkg-btn install', text: 'Install' });
          btn.onclick = () => this.context.handleInstallPackage(pkg.name);
        }
      });
    }
  }

  private renderLibraryList() {
    const libraryContainer = this.containerEl.querySelector('.library') as HTMLElement;
    if (!libraryContainer) return;
    libraryContainer.empty();

    // Category components builder
    const core = AssetsManager.getCoreComponents();
    const extra = this.context
      .getPackages()
      .filter(p => p.installed)
      .flatMap(p => p.components);
    const all = [...core, ...extra];

    const pinnedComponents = this.context.getPinnedComponents();
    const pinned = all.filter(
      c => pinnedComponents.includes(c.name) && !core.some(coreComp => coreComp.name === c.name)
    );
    const basic = [...core, ...pinned];

    const searchQuery = this.context.getSearchQuery().trim().toLowerCase();

    const categoriesMap = new Map<string, ComponentTemplate[]>();

    if (this.activeLibraryTab === 'basic') {
      // Basic Tab: Show commonly used (basic) components, optionally filtered by search
      const filteredBasic = searchQuery
        ? basic.filter(
            c =>
              c.name.toLowerCase().includes(searchQuery) ||
              c.category.toLowerCase().includes(searchQuery)
          )
        : basic;

      if (filteredBasic.length > 0) {
        categoriesMap.set('Basic', filteredBasic);
      }
    } else {
      // All Tab: Show all components grouped by their categories
      const filteredAll = searchQuery
        ? all.filter(
            c =>
              c.name.toLowerCase().includes(searchQuery) ||
              c.category.toLowerCase().includes(searchQuery)
          )
        : all;

      filteredAll.forEach(c => {
        // Core components are displayed under 'Basic'
        const category = core.some(coreComp => coreComp.name === c.name) ? 'Basic' : c.category;

        if (!categoriesMap.has(category)) {
          categoriesMap.set(category, []);
        }
        const catList = categoriesMap.get(category);
        if (catList && !catList.some(comp => comp.name === c.name)) {
          catList.push(c);
        }
      });
    }

    if (categoriesMap.size === 0) {
      libraryContainer.createDiv({
        cls: 'empty-library',
        text: 'No components found. Try installing packages!'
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

        // Pin button for non-core packages if search active
        if (searchQuery.trim() && !core.some(coreComp => coreComp.name === comp.name)) {
          const isPinned = pinnedComponents.includes(comp.name);
          const pinBtn = card.createEl('button', {
            cls: `pin-btn${isPinned ? ' pinned' : ''}`,
            title: isPinned ? 'Pinned in Basic' : 'Pin to Basic'
          });
          setIcon(pinBtn, 'pin');
          pinBtn.onclick = e => {
            e.stopPropagation();
            if (isPinned) {
              this.context.setPinnedComponents(pinnedComponents.filter(name => name !== comp.name));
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
        const compSvgParser = new DOMParser();
        const compSvgDoc = compSvgParser.parseFromString(svgMarkup, 'text/html');
        const svgNode = compSvgDoc.querySelector('svg');
        if (svgNode) {
          svgContainer.appendChild(activeDocument.importNode(svgNode, true));
        }
        card.createSpan({ cls: 'comp-label', text: comp.name });

        if (isWire) {
          const styleSelect = card.createEl('select', { cls: 'comp-style-select' });
          styleSelect.title = 'Select wire style';
          const wireStyles: { value: 'solid' | 'dashed' | 'dotted' | 'crossed'; label: string }[] =
            [
              { value: 'solid', label: 'Solid' },
              { value: 'dashed', label: 'Dashed' },
              { value: 'dotted', label: 'Dotted' },
              { value: 'crossed', label: 'Crossed' }
            ];
          const activeWireStyle = this.context.getActiveWireStyle();
          wireStyles.forEach(s => {
            const opt = styleSelect.createEl('option', { value: s.value, text: s.label });
            if (activeWireStyle === s.value) opt.selected = true;
          });
          styleSelect.onclick = e => e.stopPropagation();
          styleSelect.onchange = e => {
            e.stopPropagation();
            const val = styleSelect.value as 'solid' | 'dashed' | 'dotted' | 'crossed';
            this.context.setActiveWireStyle(val);
            this.context.handleSelectTool('wire');
            this.render();
          };
        }

        card.onclick = () => {
          this.context.handleSelectTemplate(comp);
        };
        card.onkeydown = e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.context.handleSelectTemplate(comp);
          }
        };
      });
    });
  }

  public updateToolbarClasses() {
    const toolbar = this.containerEl.querySelector('.toolbar');
    if (!toolbar) return;
    toolbar.querySelectorAll('.tool-btn').forEach(btn => btn.removeClass('active'));

    const activeTool = this.context.getActiveTool();
    const selectBtn = toolbar.querySelector('button[title^="Select / Move"]');
    const wireBtn = toolbar.querySelector('button[title^="Wire"]');
    const textBtn = toolbar.querySelector('button[title^="Text"]');
    const eraseBtn = toolbar.querySelector('button[title^="Eraser"]');

    if (activeTool === 'select' && selectBtn) selectBtn.addClass('active');
    if (activeTool === 'wire' && wireBtn) wireBtn.addClass('active');
    if (activeTool === 'text' && textBtn) textBtn.addClass('active');
    if (activeTool === 'erase' && eraseBtn) eraseBtn.addClass('active');
  }
}
