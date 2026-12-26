import { App, Modal, setIcon } from 'obsidian';
import LatexReferencer from 'main';
import { AssetsManager } from './assets-manager';
import {
  type EditorElement,
  type ComponentTemplate,
  type TikzEditorContext,
  type TikzPackage,
  type SelectedVertex
} from './types';
import { showNotice, setCssProps } from 'utils/obsidian';
import { LeftSidebar } from './components/left-sidebar';
import { CanvasGrid } from './components/canvas-grid';
import { RightSidebar } from './components/right-sidebar';
import { HistoryManager } from './utils/history-manager';
import { TikzCodec } from './utils/tikz-codec';

export class TikzEditorModal extends Modal implements TikzEditorContext {
  // Constants
  public readonly PX_PER_UNIT = 80;
  public readonly ORIGIN_X = 2000;
  public readonly ORIGIN_Y = 2000;
  public readonly CANVAS_WIDTH = 4000;
  public readonly CANVAS_HEIGHT = 4000;
  public readonly DEFAULT_STYLE = {
    bold: false,
    italic: false,
    math: false,
    color: '',
    fontSize: 12,
    thickness: 1.0
  };

  // State variables
  private elements: EditorElement[] = [];
  private activeTool: 'select' | 'wire' | 'text' | 'erase' = 'select';
  private activeWireStyle: 'solid' | 'dashed' | 'dotted' | 'crossed' = 'solid';
  private activeTemplate: ComponentTemplate | null = null;
  private selectedVertices: SelectedVertex[] = [];
  private snapToGrid = true;
  private halfGrid = true;
  private pictureOptions = '';
  private preambleLines: string[] = [];
  private passthroughStatements: string[] = [];
  private boundDoc: Document | null = null;
  private zoom = 1.0;
  private panX = 0;
  private panY = 0;
  private copiedElements: EditorElement[] = [];

  // Panning state
  private isSpacePressed = false;
  private isPanning = false;
  private panStartMouse = { x: 0, y: 0 };
  private panStartPan = { x: 0, y: 0 };

  // Sidebar / library state
  private searchQuery = '';
  private showPackageManager = false;
  private packages: TikzPackage[] = [];
  private installingPackage: string | null = null;
  private pinnedComponents: string[] = [];
  private activeTab: 'edit' | 'code' = 'edit';
  private editableCode = '';
  private codeDirty = false;

  // Helpers / Managers
  private historyManager = new HistoryManager(50);
  private codec!: TikzCodec;

  // Subcomponents
  private leftSidebar!: LeftSidebar;
  private canvasGrid!: CanvasGrid;
  private rightSidebar!: RightSidebar;

  // DOM elements
  private uiEl!: HTMLDivElement;
  private leftSidebarEl!: HTMLDivElement;
  private canvasContainerEl!: HTMLDivElement;
  private canvasWorkspaceEl!: HTMLDivElement;
  private wiresOverlayEl!: SVGElement;
  private rightSidebarEl!: HTMLDivElement;

  constructor(
    app: App,
    private plugin: LatexReferencer,
    private initialSource: string,
    private onSaveCallback?: (newSource: string) => void
  ) {
    super(app);
    this.pinnedComponents = this.plugin.settings.pinnedTikzComponents || [];
    this.codec = new TikzCodec(
      x => this.toCanvasX(x),
      y => this.toCanvasY(y),
      x => this.fromCanvasX(x),
      y => this.fromCanvasY(y),
      () => this.createId(),
      this.DEFAULT_STYLE
    );
  }

  // Getters / Setters
  getPlugin(): LatexReferencer {
    return this.plugin;
  }
  getElements() {
    return this.elements;
  }
  setElements(elements: EditorElement[]) {
    this.elements = elements;
  }
  getActiveTool() {
    return this.activeTool;
  }
  getActiveWireStyle() {
    return this.activeWireStyle;
  }
  setActiveWireStyle(style: 'solid' | 'dashed' | 'dotted' | 'crossed') {
    this.activeWireStyle = style;
  }
  getActiveTemplate() {
    return this.activeTemplate;
  }
  getSelectedVertices() {
    return this.selectedVertices;
  }
  setSelectedVertices(vertices: SelectedVertex[]) {
    this.selectedVertices = vertices;
  }
  isSnapToGrid() {
    return this.snapToGrid;
  }
  isHalfGrid() {
    return this.halfGrid;
  }
  getPictureOptions() {
    return this.pictureOptions;
  }
  getZoom() {
    return this.zoom;
  }
  setZoom(zoom: number) {
    this.zoom = zoom;
    this.updateWorkspaceTransform();
  }
  getPan() {
    return { x: this.panX, y: this.panY };
  }
  setPan(x: number, y: number) {
    this.panX = x;
    this.panY = y;
    this.updateWorkspaceTransform();
  }
  updateWorkspaceTransform() {
    if (this.canvasWorkspaceEl) {
      this.canvasWorkspaceEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    }
  }
  resetView() {
    const w = this.canvasContainerEl?.clientWidth || 800;
    const h = this.canvasContainerEl?.clientHeight || 600;
    this.zoom = 1.0;

    if (this.elements.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const el of this.elements) {
        minX = Math.min(minX, el.x, el.x2 ?? el.x);
        minY = Math.min(minY, el.y, el.y2 ?? el.y);
        maxX = Math.max(maxX, el.x, el.x2 ?? el.x);
        maxY = Math.max(maxY, el.y, el.y2 ?? el.y);
      }
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      this.panX = Math.round(w / 2 - cx * this.zoom);
      this.panY = Math.round(h / 2 - cy * this.zoom);
    } else {
      this.panX = Math.round(w / 2 - (this.ORIGIN_X + 2.5 * this.PX_PER_UNIT) * this.zoom);
      this.panY = Math.round(h / 2 - (this.ORIGIN_Y - 0.5 * this.PX_PER_UNIT) * this.zoom);
    }

    const zoomLabel = this.contentEl?.querySelector('.zoom-label');
    if (zoomLabel) {
      zoomLabel.textContent = '100%';
    }
    this.updateWorkspaceTransform();
  }
  getSearchQuery() {
    return this.searchQuery;
  }
  setSearchQuery(query: string) {
    this.searchQuery = query;
  }
  isShowPackageManager() {
    return this.showPackageManager;
  }
  setShowPackageManager(show: boolean) {
    this.showPackageManager = show;
  }
  getPackages() {
    return this.packages;
  }
  getInstallingPackage() {
    return this.installingPackage;
  }
  getPinnedComponents() {
    return this.pinnedComponents;
  }
  setPinnedComponents(pinned: string[]) {
    this.pinnedComponents = pinned;
    this.plugin.settings.pinnedTikzComponents = pinned;
    void this.plugin.saveSettings();
  }
  getActiveTab() {
    return this.activeTab;
  }
  getEditableCode() {
    return this.editableCode;
  }
  setEditableCode(code: string) {
    this.editableCode = code;
  }
  isCodeDirty() {
    return this.codeDirty;
  }
  setCodeDirty(dirty: boolean) {
    this.codeDirty = dirty;
  }
  getOnSaveCallback() {
    return this.onSaveCallback;
  }

  // Helper coordinate conversions
  toCanvasX(x: number) {
    return this.ORIGIN_X + x * this.PX_PER_UNIT;
  }

  toCanvasY(y: number) {
    return this.ORIGIN_Y - y * this.PX_PER_UNIT;
  }

  fromCanvasX(x: number) {
    return (x - this.ORIGIN_X) / this.PX_PER_UNIT;
  }

  fromCanvasY(y: number) {
    return -(y - this.ORIGIN_Y) / this.PX_PER_UNIT;
  }

  createId() {
    return `elem_${Math.random().toString(36).substring(2, 9)}`;
  }

  // History operations
  saveHistoryState() {
    this.historyManager.saveState(this.elements);
    this.updateHistoryButtons();
  }

  handleUndo() {
    const previous = this.historyManager.undo();
    if (previous !== null) {
      this.elements = previous;
      this.selectedVertices = [];
      this.renderCanvas();
      this.renderRightSidebar();
      this.updateHistoryButtons();
    }
  }

  handleRedo() {
    const next = this.historyManager.redo();
    if (next !== null) {
      this.elements = next;
      this.selectedVertices = [];
      this.renderCanvas();
      this.renderRightSidebar();
      this.updateHistoryButtons();
    }
  }

  updateHistoryButtons() {
    const undoBtn = this.contentEl.querySelector(
      '.tikz-canvas-controls button[title^="Undo"]'
    ) as HTMLButtonElement;
    const redoBtn = this.contentEl.querySelector(
      '.tikz-canvas-controls button[title^="Redo"]'
    ) as HTMLButtonElement;
    if (undoBtn) undoBtn.disabled = !this.historyManager.canUndo();
    if (redoBtn) redoBtn.disabled = !this.historyManager.canRedo();
  }

  handleSelectVertices(vertices: SelectedVertex[]) {
    this.selectedVertices = vertices;
    if (vertices.length > 0) {
      this.activeTool = 'select';
      this.activeTemplate = null;
      this.leftSidebar.updateToolbarClasses();
    }
    this.renderCanvas();
    this.renderRightSidebar();
  }

  handleAddElement(elem: Omit<EditorElement, 'id'>): EditorElement {
    const newId = this.createId();
    const newElem: EditorElement = {
      ...elem,
      id: newId
    };
    this.elements = [...this.elements, newElem];
    this.selectedVertices =
      newElem.type === 'wire'
        ? [
            { elementId: newId, vertex: 'start' },
            { elementId: newId, vertex: 'end' }
          ]
        : [{ elementId: newId, vertex: 'center' }];

    if (this.activeTool === 'text') {
      this.activeTool = 'select';
      this.activeTemplate = null;
      this.leftSidebar.updateToolbarClasses();
    }

    this.saveHistoryState();
    this.renderCanvas();
    this.renderRightSidebar();
    return newElem;
  }

  handleUpdateElementPosition(
    id: string,
    x: number,
    y: number,
    x2?: number,
    y2?: number,
    saveHistory = true
  ) {
    this.elements = this.elements.map(el => {
      if (el.id === id) {
        return { ...el, x, y, x2, y2 };
      }
      return el;
    });
    if (saveHistory) {
      this.saveHistoryState();
    }
    this.renderCanvas();
  }

  handleUpdateElement(updated: EditorElement, saveHistory = true) {
    this.elements = this.elements.map(el => (el.id === updated.id ? updated : el));
    if (saveHistory) {
      this.saveHistoryState();
    }
    this.renderCanvas();
  }

  handleUpdateElements(updatedElements: EditorElement[], saveHistory = true) {
    const updateMap = new Map(updatedElements.map(el => [el.id, el]));
    this.elements = this.elements.map(el => {
      const updated = updateMap.get(el.id);
      return updated ? updated : el;
    });
    if (saveHistory) {
      this.saveHistoryState();
    }
    this.renderCanvas();
  }

  handleDeleteElement(id: string) {
    this.handleDeleteElements([id]);
  }

  handleDeleteElements(ids: string[]) {
    if (ids.length === 0) return;
    this.elements = this.elements.filter(el => !ids.includes(el.id));
    this.selectedVertices = this.selectedVertices.filter(v => !ids.includes(v.elementId));
    this.saveHistoryState();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  handleSelectTool(tool: 'select' | 'wire' | 'text' | 'erase') {
    if (tool === 'erase' && this.selectedVertices.length > 0) {
      const uniqueIds = Array.from(new Set(this.selectedVertices.map(v => v.elementId)));
      this.handleDeleteElements(uniqueIds);
    }
    this.activeTool = tool;
    this.activeTemplate = null;
    this.selectedVertices = [];
    this.leftSidebar.updateToolbarClasses();
    this.renderLeftSidebar();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  duplicateElements(elementsToDuplicate: EditorElement[]) {
    if (elementsToDuplicate.length === 0) return;

    const offset = this.PX_PER_UNIT / 2; // Offset by half grid (40px)
    const copies = elementsToDuplicate.map(el => {
      const copy = JSON.parse(JSON.stringify(el)) as EditorElement;
      copy.id = this.createId();
      copy.x += offset;
      copy.y += offset;
      if (copy.x2 !== undefined) copy.x2 += offset;
      if (copy.y2 !== undefined) copy.y2 += offset;
      return copy;
    });

    this.elements = [...this.elements, ...copies];

    // Select the newly duplicated elements
    const newSelection: SelectedVertex[] = [];
    copies.forEach(copy => {
      if (copy.type === 'wire') {
        newSelection.push({ elementId: copy.id, vertex: 'start' });
        newSelection.push({ elementId: copy.id, vertex: 'end' });
      } else {
        newSelection.push({ elementId: copy.id, vertex: 'center' });
      }
    });

    this.selectedVertices = newSelection;
    this.activeTool = 'select';
    this.activeTemplate = null;

    this.saveHistoryState();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  handleSelectTemplate(template: ComponentTemplate) {
    this.activeTemplate = template;
    this.selectedVertices = [];
    if (template.type === 'text') {
      this.activeTool = 'text';
    } else if (template.type === 'wire') {
      this.activeTool = 'wire';
    } else {
      this.activeTool = 'select';
    }
    this.leftSidebar.updateToolbarClasses();
    this.renderLeftSidebar();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  generateTikzSource(): string {
    return this.codec.generate(
      this.elements,
      this.pictureOptions,
      this.passthroughStatements,
      this.preambleLines
    );
  }

  handleCopyCode() {
    void navigator.clipboard.writeText(this.generateTikzSource());
    showNotice('TikZ code copied to clipboard.');
  }

  handleInsertCode() {
    if (this.onSaveCallback) {
      // Never silently discard manual Code tab edits even if user switched back to Edit tab.
      const code = this.codeDirty ? this.editableCode : this.generateTikzSource();
      this.onSaveCallback(code);
    }
    this.close();
  }

  async handleInstallPackage(pkgName: string) {
    this.installingPackage = pkgName;
    this.renderLeftSidebar();
    try {
      const success = await AssetsManager.installPackage(pkgName);
      if (success) {
        if (!this.plugin.settings.installedTikzPackages) {
          this.plugin.settings.installedTikzPackages = [];
        }
        if (!this.plugin.settings.installedTikzPackages.includes(pkgName)) {
          this.plugin.settings.installedTikzPackages.push(pkgName);
          await this.plugin.saveSettings();
        }
        this.packages = [...AssetsManager.getRegistry()];
      }
    } catch (err) {
      console.error('[LeftSidebar] Error installing package:', pkgName, err);
    } finally {
      this.installingPackage = null;
      this.renderLeftSidebar();
    }
  }

  async handleUninstallPackage(pkgName: string) {
    try {
      const success = await AssetsManager.uninstallPackage(pkgName);
      if (success) {
        if (this.plugin.settings.installedTikzPackages) {
          this.plugin.settings.installedTikzPackages =
            this.plugin.settings.installedTikzPackages.filter(name => name !== pkgName);
          await this.plugin.saveSettings();
        }
        this.packages = [...AssetsManager.getRegistry()];
      }
    } catch (err) {
      console.error('[LeftSidebar] Error uninstalling package:', pkgName, err);
    } finally {
      this.renderLeftSidebar();
    }
  }

  // Toggles & tab switchers
  toggleSnapToGrid() {
    if (this.snapToGrid) {
      this.setSnappingMode('none');
    } else {
      this.setSnappingMode(this.halfGrid ? 'half' : 'grid');
    }
  }

  toggleHalfGrid() {
    if (this.halfGrid) {
      this.setSnappingMode('grid');
    } else {
      this.setSnappingMode('half');
    }
  }

  setSnappingMode(mode: 'grid' | 'half' | 'none') {
    if (mode === 'grid') {
      this.snapToGrid = true;
      this.halfGrid = false;
    } else if (mode === 'half') {
      this.snapToGrid = true;
      this.halfGrid = true;
    } else {
      this.snapToGrid = false;
    }
    this.renderLeftSidebar();
    this.renderCanvas();
  }

  togglePackageManager() {
    this.showPackageManager = !this.showPackageManager;
    this.renderLeftSidebar();
  }

  switchTab(tab: 'edit' | 'code') {
    if (this.activeTab === 'code' && tab === 'edit' && this.codeDirty) {
      try {
        const parsed = this.codec.parse(this.editableCode);
        this.elements = parsed.elements;
        this.pictureOptions = parsed.pictureOptions;
        this.preambleLines = parsed.preambleLines ?? [];
        this.passthroughStatements = parsed.passthroughStatements ?? [];
        this.codeDirty = false;
        this.saveHistoryState();
        this.renderCanvas();
      } catch (err) {
        console.error('[TikzEditorModal] Failed to parse edited TikZ code:', err);
        showNotice('Could not parse TikZ code changes; keeping previous canvas state.');
      }
    }
    this.activeTab = tab;
    if (tab === 'code' && !this.codeDirty) {
      try {
        this.editableCode = this.generateTikzSource();
      } catch (err) {
        console.error('[TikzEditorModal] Error generating TikZ code:', err);
        this.editableCode = `% Error generating TikZ code: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    this.renderRightSidebar();
  }

  // Rendering delegates
  renderLeftSidebar() {
    this.leftSidebar.render();
  }
  renderCanvas() {
    this.canvasGrid.render();
  }
  renderRightSidebar() {
    this.rightSidebar.render();
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    // Check if typing in input/textarea
    const activeEl = activeDocument.activeElement;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement).isContentEditable)
    ) {
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.activeTemplate || this.activeTool !== 'select') {
        this.activeTemplate = null;
        this.activeTool = 'select';
        this.leftSidebar.updateToolbarClasses();
        this.renderLeftSidebar();
        this.renderCanvas();
        return;
      }
      if (this.selectedVertices.length > 0) {
        this.handleSelectVertices([]);
        return;
      }
      this.close();
      return;
    }

    if (e.key === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (!this.isSpacePressed) {
        this.isSpacePressed = true;
        this.canvasContainerEl.removeClass('is-grabbing');
        this.canvasContainerEl.addClass('is-grab');
      }
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedVertices.length > 0) {
        e.preventDefault();
        const uniqueIds = Array.from(new Set(this.selectedVertices.map(v => v.elementId)));
        this.handleDeleteElements(uniqueIds);
      }
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (mod && keyLower === 's') {
      e.preventDefault();
      this.handleInsertCode();
      return;
    }

    if (mod && (keyLower === 'y' || (keyLower === 'z' && e.shiftKey))) {
      e.preventDefault();
      this.handleRedo();
      return;
    }

    if (mod && keyLower === 'z') {
      e.preventDefault();
      this.handleUndo();
      return;
    }

    if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      this.setZoom(Math.min(this.zoom + 0.1, 3.0));
      const zoomLabel = this.contentEl?.querySelector('.zoom-label');
      if (zoomLabel) zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
      return;
    }

    if (mod && e.key === '-') {
      e.preventDefault();
      this.setZoom(Math.max(this.zoom - 0.1, 0.3));
      const zoomLabel = this.contentEl?.querySelector('.zoom-label');
      if (zoomLabel) zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
      return;
    }

    if (mod && e.key === '0') {
      e.preventDefault();
      this.resetView();
      return;
    }

    if (mod && keyLower === 'a') {
      e.preventDefault();
      const allVertices: SelectedVertex[] = [];
      this.elements.forEach(elem => {
        if (elem.type === 'wire' && elem.x2 !== undefined && elem.y2 !== undefined) {
          allVertices.push({ elementId: elem.id, vertex: 'start' });
          allVertices.push({ elementId: elem.id, vertex: 'end' });
        } else {
          allVertices.push({ elementId: elem.id, vertex: 'center' });
        }
      });
      this.handleSelectVertices(allVertices);
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      if (this.selectedVertices.length > 0) {
        e.preventDefault();
        const step = e.shiftKey
          ? this.PX_PER_UNIT
          : this.isHalfGrid()
            ? this.PX_PER_UNIT / 2
            : this.PX_PER_UNIT / 4;
        let dx = 0;
        let dy = 0;
        if (e.key === 'ArrowLeft') dx = -step;
        if (e.key === 'ArrowRight') dx = step;
        if (e.key === 'ArrowUp') dy = -step;
        if (e.key === 'ArrowDown') dy = step;

        const selVertices = this.selectedVertices;
        const updated = this.elements.map(elem => {
          const el = { ...elem };
          if (el.type === 'wire' && el.x2 !== undefined && el.y2 !== undefined) {
            const hasStart = selVertices.some(v => v.elementId === el.id && v.vertex === 'start');
            const hasEnd = selVertices.some(v => v.elementId === el.id && v.vertex === 'end');
            if (hasStart) {
              el.x += dx;
              el.y += dy;
            }
            if (hasEnd) {
              el.x2 += dx;
              el.y2 += dy;
            }
          } else {
            const hasCenter = selVertices.some(v => v.elementId === el.id && v.vertex === 'center');
            if (hasCenter) {
              el.x += dx;
              el.y += dy;
            }
          }
          return el;
        });

        this.setElements(updated);
        this.codeDirty = false;
        this.renderCanvas();
        this.saveHistoryState();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      const uniqueIds = Array.from(new Set(this.selectedVertices.map(v => v.elementId)));
      const selectedElements = this.elements.filter(el => uniqueIds.includes(el.id));
      if (selectedElements.length > 0) {
        this.copiedElements = JSON.parse(JSON.stringify(selectedElements)) as EditorElement[];
        showNotice(`Copied ${selectedElements.length} component(s)`);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      if (this.copiedElements && this.copiedElements.length > 0) {
        this.duplicateElements(this.copiedElements);
        const offset = this.PX_PER_UNIT / 2;
        this.copiedElements.forEach(el => {
          el.x += offset;
          el.y += offset;
          if (el.x2 !== undefined) el.x2 += offset;
          if (el.y2 !== undefined) el.y2 += offset;
        });
        showNotice(`Pasted ${this.copiedElements.length} component(s)`);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      const uniqueIds = Array.from(new Set(this.selectedVertices.map(v => v.elementId)));
      const selectedElements = this.elements.filter(el => uniqueIds.includes(el.id));
      if (selectedElements.length > 0) {
        this.duplicateElements(selectedElements);
        showNotice(`Duplicated ${selectedElements.length} component(s)`);
      }
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }

    const key = e.key.toLowerCase();
    if (key === 'v' || key === 's') {
      e.preventDefault();
      this.handleSelectTool('select');
    } else if (key === 'w') {
      e.preventDefault();
      this.handleSelectTool('wire');
    } else if (key === 't') {
      e.preventDefault();
      this.handleSelectTool('text');
    } else if (key === 'e') {
      e.preventDefault();
      this.handleSelectTool('erase');
    } else if (key === 'g') {
      e.preventDefault();
      this.setSnappingMode('grid');
    } else if (key === 'h') {
      e.preventDefault();
      this.setSnappingMode('half');
    } else if (key === 'u') {
      e.preventDefault();
      this.setSnappingMode('none');
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.code === 'Space') {
      const activeEl = activeDocument.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          (activeEl as HTMLElement).isContentEditable)
      ) {
        return;
      }
      this.isSpacePressed = false;
      this.canvasContainerEl.removeClass('is-grab');
      this.canvasContainerEl.removeClass('is-grabbing');
    }
  };

  // Modal Lifecycles
  onOpen() {
    this.plugin.isTikzEditorOpen = true;

    const removeOverlays = (doc: Document) => {
      doc.querySelectorAll('.tikz-live-preview-overlay').forEach(el => el.remove());
    };
    const modalDoc = this.modalEl.ownerDocument;
    removeOverlays(modalDoc);
    if (this.app.workspace.containerEl?.ownerDocument) {
      removeOverlays(this.app.workspace.containerEl.ownerDocument);
    }

    const { contentEl, containerEl } = this;
    contentEl.empty();

    // Set custom CSS classes and sizes
    this.modalEl.addClass('tikz-editor-modal');

    setCssProps(containerEl, {
      '--dialog-width': '95vw',
      '--dialog-height': '90vh'
    });

    // Title of the modal
    this.titleEl.setText('TikZ graphical editor');
    this.titleEl.addClass('texcore-tikz-modal-title');

    if (this.onSaveCallback) {
      const headerBtn = this.modalEl.createEl('button', {
        cls: 'tikz-header-save-btn',
        text: 'Update block'
      });
      headerBtn.onclick = () => {
        this.handleInsertCode();
      };
    }

    // Build overall UI layout elements
    this.uiEl = contentEl.createDiv({ cls: 'tikz-editor-ui' });
    this.leftSidebarEl = this.uiEl.createDiv({ cls: 'left-sidebar' });

    // Canvas area wrapper that stays fixed (so floating controls do not scroll)
    const canvasAreaEl = this.uiEl.createDiv({ cls: 'canvas-area' });
    this.canvasContainerEl = canvasAreaEl.createDiv({ cls: 'canvas-grid-container' });

    this.rightSidebarEl = this.uiEl.createDiv({ cls: 'right-sidebar' });

    // Initialize package manager listings
    const installed = this.plugin.settings.installedTikzPackages || [];
    for (const pkg of AssetsManager.getRegistry()) {
      pkg.installed = installed.includes(pkg.name);
    }
    this.packages = [...AssetsManager.getRegistry()];

    this.boundDoc = this.modalEl.ownerDocument;
    this.boundDoc.addEventListener('keydown', this.handleKeyDown);
    this.boundDoc.addEventListener('keyup', this.handleKeyUp);

    // Add manual close button click handler
    const closeBtn = this.modalEl.querySelector<HTMLElement>('.modal-close-button');
    if (closeBtn) {
      closeBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      });
    }

    // Parse initial source code if present
    this.elements = [];
    this.preambleLines = [];
    this.passthroughStatements = [];
    if (this.initialSource) {
      const parsedResult = this.codec.parse(this.initialSource);
      this.elements = parsedResult.elements;
      this.pictureOptions = parsedResult.pictureOptions;
      this.preambleLines = parsedResult.preambleLines ?? [];
      this.passthroughStatements = parsedResult.passthroughStatements ?? [];
    }

    // Initial history state
    this.historyManager.clear();
    this.saveHistoryState();

    // Construct Subcomponents
    this.leftSidebar = new LeftSidebar(this, this.leftSidebarEl);
    this.rightSidebar = new RightSidebar(this, this.rightSidebarEl);

    // Build canvas DOM layout inside modal
    this.buildCanvasDOM();

    // Render components
    this.renderLeftSidebar();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
    this.plugin.isTikzEditorOpen = false;

    if (this.boundDoc) {
      this.boundDoc.removeEventListener('keydown', this.handleKeyDown);
      this.boundDoc.removeEventListener('keyup', this.handleKeyUp);
      this.boundDoc = null;
    }
  }

  // DOM Builders
  private buildCanvasDOM() {
    this.canvasContainerEl.empty();

    // Get the parent canvas-area element to float controls
    const canvasAreaEl = this.canvasContainerEl.parentElement || this.canvasContainerEl;
    canvasAreaEl.querySelectorAll('.tikz-canvas-controls').forEach(el => el.remove());

    // Floating controls
    const controls = canvasAreaEl.createDiv({ cls: 'tikz-canvas-controls' });

    const zoomOutBtn = controls.createEl('button', { title: 'Zoom out (Ctrl + -)' });
    setIcon(zoomOutBtn, 'zoom-out');
    zoomOutBtn.onclick = () => {
      const oldZoom = this.zoom;
      this.zoom = Math.max(this.zoom - 0.1, 0.3);
      const w = this.canvasContainerEl.clientWidth || 800;
      const h = this.canvasContainerEl.clientHeight || 600;
      const centerX = w / 2;
      const centerY = h / 2;
      const canvasX = (centerX - this.panX) / oldZoom;
      const canvasY = (centerY - this.panY) / oldZoom;
      this.panX = centerX - canvasX * this.zoom;
      this.panY = centerY - canvasY * this.zoom;
      zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
      this.updateWorkspaceTransform();
    };

    const zoomLabel = controls.createSpan({ cls: 'zoom-label', text: '100%' });

    const zoomInBtn = controls.createEl('button', { title: 'Zoom in (Ctrl + +)' });
    setIcon(zoomInBtn, 'zoom-in');
    zoomInBtn.onclick = () => {
      const oldZoom = this.zoom;
      this.zoom = Math.min(this.zoom + 0.1, 3.0);
      const w = this.canvasContainerEl.clientWidth || 800;
      const h = this.canvasContainerEl.clientHeight || 600;
      const centerX = w / 2;
      const centerY = h / 2;
      const canvasX = (centerX - this.panX) / oldZoom;
      const canvasY = (centerY - this.panY) / oldZoom;
      this.panX = centerX - canvasX * this.zoom;
      this.panY = centerY - canvasY * this.zoom;
      zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
      this.updateWorkspaceTransform();
    };

    const resetBtn = controls.createEl('button', { title: 'Center view (Ctrl + 0)' });
    setIcon(resetBtn, 'crosshair');
    resetBtn.onclick = () => this.resetView();

    controls.createDiv({ cls: 'divider' });

    const undoBtn = controls.createEl('button', { title: 'Undo (Ctrl + Z)' });
    undoBtn.disabled = true;
    setIcon(undoBtn, 'undo-2');
    undoBtn.onclick = () => this.handleUndo();

    const redoBtn = controls.createEl('button', { title: 'Redo (Ctrl + Y)' });
    redoBtn.disabled = true;
    setIcon(redoBtn, 'redo-2');
    redoBtn.onclick = () => this.handleRedo();

    // Workspace
    this.canvasWorkspaceEl = this.canvasContainerEl.createDiv({ cls: 'canvas-workspace' });
    this.canvasWorkspaceEl.addClass('texcore-tikz-workspace-origin');

    // Grid lines
    this.canvasWorkspaceEl.createDiv({ cls: 'grid-background' });

    // SVG elements
    const svgNS = 'http://www.w3.org/2000/svg';
    const axisOverlay = activeDocument.createElementNS(svgNS, 'svg');
    axisOverlay.setAttribute('class', 'axis-overlay');
    axisOverlay.setAttribute('width', this.CANVAS_WIDTH.toString());
    axisOverlay.setAttribute('height', this.CANVAS_HEIGHT.toString());
    this.canvasWorkspaceEl.appendChild(axisOverlay);

    this.wiresOverlayEl = activeDocument.createElementNS(svgNS, 'svg');
    this.wiresOverlayEl.setAttribute('class', 'wires-overlay');
    this.wiresOverlayEl.setAttribute('width', this.CANVAS_WIDTH.toString());
    this.wiresOverlayEl.setAttribute('height', this.CANVAS_HEIGHT.toString());
    this.canvasWorkspaceEl.appendChild(this.wiresOverlayEl);

    // Instantiate CanvasGrid coordinator
    this.canvasGrid = new CanvasGrid(
      this,
      this.canvasContainerEl,
      this.canvasWorkspaceEl,
      this.wiresOverlayEl
    );

    // Panning handler via Spacebar + Left Click or Middle Click
    this.canvasContainerEl.addEventListener(
      'mousedown',
      e => {
        if (e.button === 1 || (e.button === 0 && this.isSpacePressed)) {
          e.preventDefault();
          e.stopPropagation();
          this.isPanning = true;
          this.canvasContainerEl.removeClass('is-grab');
          this.canvasContainerEl.addClass('is-grabbing');
          this.panStartMouse = { x: e.clientX, y: e.clientY };
          this.panStartPan = { x: this.panX, y: this.panY };

          const onMouseMove = (moveEvent: MouseEvent) => {
            if (!this.isPanning) return;
            const dx = moveEvent.clientX - this.panStartMouse.x;
            const dy = moveEvent.clientY - this.panStartMouse.y;
            this.panX = this.panStartPan.x + dx;
            this.panY = this.panStartPan.y + dy;
            this.updateWorkspaceTransform();
          };

          const onMouseUp = () => {
            this.isPanning = false;
            this.canvasContainerEl.removeClass('is-grabbing');
            if (this.isSpacePressed) {
              this.canvasContainerEl.addClass('is-grab');
            } else {
              this.canvasContainerEl.removeClass('is-grab');
            }
            activeDocument.removeEventListener('mousemove', onMouseMove);
            activeDocument.removeEventListener('mouseup', onMouseUp);
          };

          activeDocument.addEventListener('mousemove', onMouseMove);
          activeDocument.addEventListener('mouseup', onMouseUp);
        }
      },
      true
    );

    // Mouse wheel / Trackpad pan & zoom listener
    this.canvasContainerEl.addEventListener(
      'wheel',
      e => {
        const activeEl = activeDocument.activeElement;
        if (
          activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            (activeEl as HTMLElement).isContentEditable)
        ) {
          return;
        }
        e.preventDefault();

        if (e.ctrlKey || e.metaKey) {
          const oldZoom = this.zoom;
          const zoomFactor = 0.05;
          const newZoom =
            e.deltaY < 0
              ? Math.min(this.zoom + zoomFactor, 3.0)
              : Math.max(this.zoom - zoomFactor, 0.3);

          if (newZoom !== oldZoom) {
            const rect = this.canvasContainerEl.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;

            const canvasX = (mouseX - this.panX) / oldZoom;
            const canvasY = (mouseY - this.panY) / oldZoom;

            this.zoom = newZoom;
            this.panX = mouseX - canvasX * newZoom;
            this.panY = mouseY - canvasY * newZoom;

            const zoomLabel = this.contentEl.querySelector('.zoom-label');
            if (zoomLabel) {
              zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
            }
            this.updateWorkspaceTransform();
          }
        } else {
          this.panX -= e.deltaX;
          this.panY -= e.deltaY;
          this.updateWorkspaceTransform();
        }
      },
      { passive: false }
    );

    // Initial view positioning
    window.setTimeout(() => {
      this.resetView();
    }, 0);
  }
}
