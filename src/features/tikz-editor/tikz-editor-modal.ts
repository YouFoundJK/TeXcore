import { App, Modal, setIcon } from 'obsidian';
import LatexReferencer from 'main';
import { AssetsManager } from './assets-manager';
import {
  type ComponentTemplate,
  type EditorElement,
  type EditorTool,
  type LineStyleType,
  type SelectedVertex,
  type SnappingMode,
  type TikzEditorContext,
  type TikzPackage
} from './types';
import { setCssProps, showNotice } from 'utils/obsidian';
import { LeftSidebar } from './components/left-sidebar';
import { CanvasGrid } from './components/canvas-grid';
import { RightSidebar } from './components/right-sidebar';
import { HistoryManager } from './utils/history-manager';
import { TikzCodec } from './utils/tikz-codec';
import {
  alignElements,
  distributeElements,
  flipElements,
  getElementBounds,
  reorderElements,
  repeatElementsArray,
  rotateSelection90
} from './utils/transform-tools';
import { SVG_NS } from './constants';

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
  private activeTool: EditorTool = 'select';
  private activeWireStyle: LineStyleType = 'solid';
  private activeTemplate: ComponentTemplate | null = null;
  private selectedVertices: SelectedVertex[] = [];
  private snappingMode: SnappingMode = 'half';
  private pictureOptions = '';
  private preambleLines: string[] = [];
  private passthroughStatements: string[] = [];
  private boundDoc: Document | null = null;
  private zoom = 1.0;
  private panX = 0;
  private panY = 0;
  private copiedElements: EditorElement[] = [];
  private pasteCount = 0;
  private cleanupActivePan: (() => void) | null = null;
  private livePreviewOpen = false;
  private livePreviewTimer: number | null = null;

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
  private livePreviewCardEl: HTMLDivElement | null = null;
  private livePreviewBodyEl: HTMLDivElement | null = null;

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
  getElements(): EditorElement[] {
    return this.elements;
  }
  setElements(elements: EditorElement[]): void {
    this.elements = elements;
  }
  getActiveTool(): EditorTool {
    return this.activeTool;
  }
  getActiveWireStyle(): LineStyleType {
    return this.activeWireStyle;
  }
  setActiveWireStyle(style: LineStyleType): void {
    this.activeWireStyle = style;
  }
  getActiveTemplate(): ComponentTemplate | null {
    return this.activeTemplate;
  }
  getSelectedVertices(): SelectedVertex[] {
    return this.selectedVertices;
  }
  setSelectedVertices(vertices: SelectedVertex[]): void {
    this.selectedVertices = vertices;
  }
  isSnapToGrid(): boolean {
    return this.snappingMode !== 'none';
  }
  isHalfGrid(): boolean {
    return this.snappingMode === 'half';
  }
  getSnappingMode(): SnappingMode {
    return this.snappingMode;
  }
  getSnapStepPx(): number {
    if (this.snappingMode === 'quarter') return this.PX_PER_UNIT / 4;
    if (this.snappingMode === 'half') return this.PX_PER_UNIT / 2;
    return this.PX_PER_UNIT;
  }
  getPictureOptions(): string {
    return this.pictureOptions;
  }
  getPassthroughStatements(): string[] {
    return this.passthroughStatements;
  }
  setPassthroughStatements(stmts: string[]): void {
    this.passthroughStatements = stmts;
  }
  isLivePreviewOpen(): boolean {
    return this.livePreviewOpen;
  }
  toggleLivePreview(): void {
    this.livePreviewOpen = !this.livePreviewOpen;
    this.updateLivePreviewVisibility();
    if (this.livePreviewOpen) this.scheduleLivePreviewRender(0);
    const btn = this.contentEl?.querySelector('button[title^="Live TikZ preview"]');
    if (btn) {
      if (this.livePreviewOpen) btn.addClass('active');
      else btn.removeClass('active');
    }
  }
  getZoom(): number {
    return this.zoom;
  }
  setZoom(zoom: number): void {
    this.zoom = zoom;
    this.updateWorkspaceTransform();
  }
  getPan(): { x: number; y: number } {
    return { x: this.panX, y: this.panY };
  }
  setPan(x: number, y: number): void {
    this.panX = x;
    this.panY = y;
    this.updateWorkspaceTransform();
  }
  updateWorkspaceTransform(): void {
    if (this.canvasWorkspaceEl) {
      this.canvasWorkspaceEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    }
  }

  resetView(): void {
    const w = this.canvasContainerEl?.clientWidth || 800;
    const h = this.canvasContainerEl?.clientHeight || 600;

    if (this.elements.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const el of this.elements) {
        const b = getElementBounds(el, this.PX_PER_UNIT);
        minX = Math.min(minX, b.minX);
        minY = Math.min(minY, b.minY);
        maxX = Math.max(maxX, b.maxX);
        maxY = Math.max(maxY, b.maxY);
      }
      const spanW = Math.max(120, maxX - minX + 120);
      const spanH = Math.max(120, maxY - minY + 120);
      const fitZoom = Math.min(1.5, Math.max(0.4, Math.min(w / spanW, h / spanH)));
      this.zoom = Number(fitZoom.toFixed(2));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      this.panX = Math.round(w / 2 - cx * this.zoom);
      this.panY = Math.round(h / 2 - cy * this.zoom);
    } else {
      this.zoom = 1.0;
      this.panX = Math.round(w / 2 - (this.ORIGIN_X + 2.5 * this.PX_PER_UNIT) * this.zoom);
      this.panY = Math.round(h / 2 - (this.ORIGIN_Y - 0.5 * this.PX_PER_UNIT) * this.zoom);
    }

    const zoomLabel = this.contentEl?.querySelector('.zoom-label');
    if (zoomLabel) {
      zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    }
    this.updateWorkspaceTransform();
  }

  getSearchQuery(): string {
    return this.searchQuery;
  }
  setSearchQuery(query: string): void {
    this.searchQuery = query;
  }
  isShowPackageManager(): boolean {
    return this.showPackageManager;
  }
  setShowPackageManager(show: boolean): void {
    this.showPackageManager = show;
  }
  getPackages(): TikzPackage[] {
    return this.packages;
  }
  getInstallingPackage(): string | null {
    return this.installingPackage;
  }
  getPinnedComponents(): string[] {
    return this.pinnedComponents;
  }
  setPinnedComponents(pinned: string[]): void {
    this.pinnedComponents = pinned;
    this.plugin.settings.pinnedTikzComponents = pinned;
    void this.plugin.saveSettings();
  }
  getActiveTab(): 'edit' | 'code' {
    return this.activeTab;
  }
  getEditableCode(): string {
    return this.editableCode;
  }
  setEditableCode(code: string): void {
    this.editableCode = code;
  }
  isCodeDirty(): boolean {
    return this.codeDirty;
  }
  setCodeDirty(dirty: boolean): void {
    this.codeDirty = dirty;
  }
  getOnSaveCallback(): ((newSource: string) => void) | undefined {
    return this.onSaveCallback;
  }

  // Coordinate conversions
  toCanvasX(x: number): number {
    return this.ORIGIN_X + x * this.PX_PER_UNIT;
  }
  toCanvasY(y: number): number {
    return this.ORIGIN_Y - y * this.PX_PER_UNIT;
  }
  fromCanvasX(x: number): number {
    return (x - this.ORIGIN_X) / this.PX_PER_UNIT;
  }
  fromCanvasY(y: number): number {
    return -(y - this.ORIGIN_Y) / this.PX_PER_UNIT;
  }
  createId(): string {
    return `elem_${Math.random().toString(36).substring(2, 9)}`;
  }

  // History operations
  saveHistoryState(): void {
    this.historyManager.saveState(this.elements);
    this.updateHistoryButtons();
    if (this.livePreviewOpen) this.scheduleLivePreviewRender(350);
  }

  handleUndo(): void {
    const previous = this.historyManager.undo();
    if (previous !== null) {
      this.elements = previous;
      this.selectedVertices = [];
      this.renderCanvas();
      this.renderRightSidebar();
      this.updateHistoryButtons();
      if (this.livePreviewOpen) this.scheduleLivePreviewRender(350);
    }
  }

  handleRedo(): void {
    const next = this.historyManager.redo();
    if (next !== null) {
      this.elements = next;
      this.selectedVertices = [];
      this.renderCanvas();
      this.renderRightSidebar();
      this.updateHistoryButtons();
      if (this.livePreviewOpen) this.scheduleLivePreviewRender(350);
    }
  }

  updateHistoryButtons(): void {
    const undoBtn = this.contentEl.querySelector<HTMLButtonElement>(
      '.tikz-canvas-controls button[title^="Undo"]'
    );
    const redoBtn = this.contentEl.querySelector<HTMLButtonElement>(
      '.tikz-canvas-controls button[title^="Redo"]'
    );
    if (undoBtn) undoBtn.disabled = !this.historyManager.canUndo();
    if (redoBtn) redoBtn.disabled = !this.historyManager.canRedo();
  }

  handleSelectVertices(vertices: SelectedVertex[]): void {
    this.selectedVertices = vertices;
    if (vertices.length > 0 && this.activeTool !== 'select') {
      this.activeTool = 'select';
      this.activeTemplate = null;
      this.leftSidebar.updateToolbarClasses();
    }
    this.renderCanvas();
    this.renderRightSidebar();
  }

  handleAddElement(elem: Omit<EditorElement, 'id'>): EditorElement {
    const newId = this.createId();
    const newElem: EditorElement = { ...elem, id: newId };
    this.elements = [...this.elements, newElem];
    this.selectedVertices =
      newElem.type === 'wire'
        ? [
            { elementId: newId, vertex: 'start' },
            { elementId: newId, vertex: 'end' }
          ]
        : newElem.type === 'polyline' && newElem.points
          ? newElem.points.map((_, idx) => ({ elementId: newId, vertex: idx }))
          : [{ elementId: newId, vertex: 'center' }];

    if (this.activeTool === 'text' || this.activeTool === 'polyline') {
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
  ): void {
    this.elements = this.elements.map(el => (el.id === id ? { ...el, x, y, x2, y2 } : el));
    if (saveHistory) this.saveHistoryState();
    this.renderCanvas();
  }

  handleUpdateElement(updated: EditorElement, saveHistory = true): void {
    this.elements = this.elements.map(el => (el.id === updated.id ? updated : el));
    if (saveHistory) this.saveHistoryState();
    this.renderCanvas();
  }

  handleUpdateElements(updatedElements: EditorElement[], saveHistory = true): void {
    const updateMap = new Map(updatedElements.map(el => [el.id, el]));
    this.elements = this.elements.map(el => updateMap.get(el.id) ?? el);
    if (saveHistory) this.saveHistoryState();
    this.renderCanvas();
  }

  handleDeleteElement(id: string): void {
    this.handleDeleteElements([id]);
  }

  handleDeleteElements(ids: string[]): void {
    if (ids.length === 0) return;
    this.elements = this.elements.filter(el => !ids.includes(el.id));
    this.selectedVertices = this.selectedVertices.filter(v => !ids.includes(v.elementId));
    this.saveHistoryState();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  handleSelectTool(tool: EditorTool): void {
    this.canvasGrid?.cancelActiveDrafts();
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

  private getSelectedIdSet(): Set<string> {
    return new Set(this.selectedVertices.map(v => v.elementId));
  }

  // CAD Manipulation delegates
  alignSelected(mode: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'): void {
    const ids = this.getSelectedIdSet();
    if (ids.size < 2) return;
    this.elements = alignElements(this.elements, ids, mode, this.PX_PER_UNIT);
    this.saveHistoryState();
    this.renderCanvas();
  }

  distributeSelected(axis: 'horizontal' | 'vertical'): void {
    const ids = this.getSelectedIdSet();
    if (ids.size < 3) return;
    this.elements = distributeElements(this.elements, ids, axis, this.PX_PER_UNIT);
    this.saveHistoryState();
    this.renderCanvas();
  }

  flipSelected(axis: 'horizontal' | 'vertical'): void {
    const ids = this.getSelectedIdSet();
    if (ids.size === 0) return;
    this.elements = flipElements(this.elements, ids, axis, this.PX_PER_UNIT);
    this.saveHistoryState();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  rotateSelected90(dir: 'cw' | 'ccw'): void {
    const ids = this.getSelectedIdSet();
    if (ids.size === 0) return;
    this.elements = rotateSelection90(this.elements, ids, dir, this.PX_PER_UNIT);
    this.saveHistoryState();
    this.renderCanvas();
    this.renderRightSidebar();
  }

  reorderSelected(action: 'front' | 'back' | 'forward' | 'backward'): void {
    const ids = this.getSelectedIdSet();
    if (ids.size === 0) return;
    this.elements = reorderElements(this.elements, ids, action);
    this.saveHistoryState();
    this.renderCanvas();
  }

  repeatSelected(count: number, dxUnits: number, dyUnits: number): void {
    const ids = this.getSelectedIdSet();
    const sel = this.elements.filter(el => ids.has(el.id));
    if (sel.length === 0) return;
    const copies = repeatElementsArray(sel, count, dxUnits, dyUnits, this.PX_PER_UNIT, () =>
      this.createId()
    );
    this.elements = [...this.elements, ...copies];
    this.saveHistoryState();
    this.renderCanvas();
    showNotice(`Added ${copies.length} repeated element(s).`);
  }

  duplicateElements(elementsToDuplicate: EditorElement[], offsetMultiplier = 1): void {
    if (elementsToDuplicate.length === 0) return;
    const offset = (this.PX_PER_UNIT / 2) * offsetMultiplier;
    const copies = elementsToDuplicate.map(el => {
      const copy = JSON.parse(JSON.stringify(el)) as EditorElement;
      copy.id = this.createId();
      copy.x += offset;
      copy.y += offset;
      if (copy.x2 !== undefined) copy.x2 += offset;
      if (copy.y2 !== undefined) copy.y2 += offset;
      if (copy.points) copy.points = copy.points.map(p => ({ x: p.x + offset, y: p.y + offset }));
      return copy;
    });

    this.elements = [...this.elements, ...copies];
    const newSelection: SelectedVertex[] = [];
    copies.forEach(copy => {
      if (copy.type === 'wire') {
        newSelection.push({ elementId: copy.id, vertex: 'start' });
        newSelection.push({ elementId: copy.id, vertex: 'end' });
      } else if (copy.type === 'polyline' && copy.points) {
        copy.points.forEach((_, idx) => newSelection.push({ elementId: copy.id, vertex: idx }));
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

  handleSelectTemplate(template: ComponentTemplate): void {
    this.canvasGrid?.cancelActiveDrafts();
    this.activeTemplate = template;
    this.selectedVertices = [];
    if (template.type === 'text') this.activeTool = 'text';
    else if (template.name === 'Curved wire' || template.name === 'Curved arrow') {
      this.activeTool = 'curve';
    } else if (template.type === 'wire') this.activeTool = 'wire';
    else this.activeTool = 'select';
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

  handleCopyCode(): void {
    void navigator.clipboard.writeText(this.generateTikzSource());
    showNotice('TikZ code copied to clipboard.');
  }

  handleInsertCode(): void {
    if (this.onSaveCallback) {
      const code = this.codeDirty ? this.editableCode : this.generateTikzSource();
      this.onSaveCallback(code);
    }
    this.close();
  }

  private async handleExportSvg(): Promise<void> {
    if (!this.plugin.tikzRenderer) {
      showNotice('TikZ renderer is not ready yet.');
      return;
    }
    try {
      const source = this.codeDirty ? this.editableCode : this.generateTikzSource();
      const svg = await this.plugin.tikzRenderer.render(source);
      if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const serializer = new XMLSerializer();
      const data = serializer.serializeToString(svg);
      const blob = new Blob([data], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = activeDocument.createElement('a');
      link.href = url;
      link.download = 'tikz_diagram.svg';
      activeDocument.body.appendChild(link);
      link.click();
      activeDocument.body.removeChild(link);
      URL.revokeObjectURL(url);
      showNotice('TikZ diagram exported as SVG.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(`Export failed: ${msg}`);
    }
  }

  private updateLivePreviewVisibility(): void {
    if (!this.livePreviewCardEl) return;
    if (this.livePreviewOpen) {
      this.livePreviewCardEl.removeClass('texcore-hidden-block');
    } else {
      this.livePreviewCardEl.addClass('texcore-hidden-block');
    }
  }

  private scheduleLivePreviewRender(delayMs = 350): void {
    if (this.livePreviewTimer !== null) {
      window.clearTimeout(this.livePreviewTimer);
      this.livePreviewTimer = null;
    }
    if (!this.livePreviewOpen || !this.livePreviewBodyEl) return;
    this.livePreviewTimer = window.setTimeout(() => {
      this.livePreviewTimer = null;
      const body = this.livePreviewBodyEl;
      if (!body || !this.livePreviewOpen) return;
      const source = this.codeDirty ? this.editableCode : this.generateTikzSource();
      if (!this.plugin.tikzRenderer) {
        body.empty();
        body.createDiv({ cls: 'tikzjax-error', text: 'TikZJax renderer is disabled.' });
        return;
      }
      body.empty();
      body.createDiv({ text: 'Rendering...' });
      void this.plugin.tikzRenderer
        .render(source)
        .then(svg => {
          if (!this.livePreviewBodyEl) return;
          this.livePreviewBodyEl.empty();
          this.livePreviewBodyEl.appendChild(svg);
        })
        .catch((err: unknown) => {
          if (!this.livePreviewBodyEl) return;
          this.livePreviewBodyEl.empty();
          const msg = err instanceof Error ? err.message : String(err);
          this.livePreviewBodyEl.createDiv({ cls: 'tikzjax-error', text: msg });
        });
    }, delayMs);
  }

  async handleInstallPackage(pkgName: string): Promise<void> {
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

  async handleUninstallPackage(pkgName: string): Promise<void> {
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

  // Snapping toggles & tab switchers
  toggleSnapToGrid(): void {
    this.setSnappingMode(this.snappingMode === 'none' ? 'half' : 'none');
  }
  toggleHalfGrid(): void {
    this.setSnappingMode(this.snappingMode === 'half' ? 'grid' : 'half');
  }
  setSnappingMode(mode: SnappingMode): void {
    this.snappingMode = mode;
    this.renderLeftSidebar();
    this.renderCanvas();
  }
  togglePackageManager(): void {
    this.showPackageManager = !this.showPackageManager;
    this.renderLeftSidebar();
  }

  switchTab(tab: 'edit' | 'code'): void {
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
  renderLeftSidebar(): void {
    this.leftSidebar.render();
  }
  renderCanvas(): void {
    this.canvasGrid.render();
  }
  renderRightSidebar(): void {
    this.rightSidebar.render();
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    const activeEl = activeDocument.activeElement;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        (activeEl as HTMLElement).isContentEditable)
    ) {
      return;
    }

    if (e.key === 'Enter' && this.canvasGrid?.hasActivePolyline()) {
      e.preventDefault();
      this.canvasGrid.commitActivePolyline(false);
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.canvasGrid?.hasActivePolyline()) {
        this.canvasGrid.cancelActiveDrafts();
        return;
      }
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
        } else if (elem.type === 'polyline' && elem.points) {
          elem.points.forEach((_, idx) => allVertices.push({ elementId: elem.id, vertex: idx }));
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
        const step = e.shiftKey ? this.PX_PER_UNIT : this.getSnapStepPx();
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
            if (selVertices.some(v => v.elementId === el.id && v.vertex === 'start')) {
              el.x += dx;
              el.y += dy;
            }
            if (selVertices.some(v => v.elementId === el.id && v.vertex === 'end')) {
              el.x2 += dx;
              el.y2 += dy;
            }
          } else if (el.type === 'polyline' && el.points) {
            if (selVertices.some(v => v.elementId === el.id)) {
              el.points = el.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
              el.x += dx;
              el.y += dy;
            }
          } else if (selVertices.some(v => v.elementId === el.id && v.vertex === 'center')) {
            el.x += dx;
            el.y += dy;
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

    if (mod && keyLower === 'c') {
      e.preventDefault();
      const uniqueIds = Array.from(new Set(this.selectedVertices.map(v => v.elementId)));
      const selectedElements = this.elements.filter(el => uniqueIds.includes(el.id));
      if (selectedElements.length > 0) {
        this.copiedElements = JSON.parse(JSON.stringify(selectedElements)) as EditorElement[];
        this.pasteCount = 0;
        showNotice(`Copied ${selectedElements.length} component(s).`);
      }
      return;
    }
    if (mod && keyLower === 'v') {
      e.preventDefault();
      if (this.copiedElements.length > 0) {
        this.pasteCount += 1;
        this.duplicateElements(this.copiedElements, this.pasteCount);
        showNotice(`Pasted ${this.copiedElements.length} component(s).`);
      }
      return;
    }
    if (mod && keyLower === 'd') {
      e.preventDefault();
      const uniqueIds = Array.from(new Set(this.selectedVertices.map(v => v.elementId)));
      const selectedElements = this.elements.filter(el => uniqueIds.includes(el.id));
      if (selectedElements.length > 0) {
        this.duplicateElements(selectedElements);
        showNotice(`Duplicated ${selectedElements.length} component(s).`);
      }
      return;
    }

    if (mod || e.altKey) return;

    if (keyLower === 'v' || keyLower === 's') {
      e.preventDefault();
      this.handleSelectTool('select');
    } else if (keyLower === 'w') {
      e.preventDefault();
      this.handleSelectTool('wire');
    } else if (keyLower === 'p') {
      e.preventDefault();
      this.handleSelectTool('polyline');
    } else if (keyLower === 'c') {
      e.preventDefault();
      this.handleSelectTool('curve');
    } else if (keyLower === 'r') {
      e.preventDefault();
      this.handleSelectTool('rect');
    } else if (keyLower === 'o') {
      e.preventDefault();
      this.handleSelectTool('circle');
    } else if (keyLower === 't') {
      e.preventDefault();
      this.handleSelectTool('text');
    } else if (keyLower === 'e') {
      e.preventDefault();
      this.handleSelectTool('erase');
    } else if (keyLower === 'g') {
      e.preventDefault();
      this.setSnappingMode('grid');
    } else if (keyLower === 'h') {
      e.preventDefault();
      this.setSnappingMode('half');
    } else if (keyLower === 'q') {
      e.preventDefault();
      this.setSnappingMode('quarter');
    } else if (keyLower === 'u') {
      e.preventDefault();
      this.setSnappingMode('none');
    } else if (e.key === '[') {
      e.preventDefault();
      this.reorderSelected('backward');
    } else if (e.key === ']') {
      e.preventDefault();
      this.reorderSelected('forward');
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

  onOpen(): void {
    this.plugin.isTikzEditorOpen = true;

    const removeOverlays = (doc: Document) => {
      doc.querySelectorAll('.tikz-live-preview-overlay').forEach(el => el.remove());
    };
    removeOverlays(this.modalEl.ownerDocument);
    if (this.app.workspace.containerEl?.ownerDocument) {
      removeOverlays(this.app.workspace.containerEl.ownerDocument);
    }

    const { contentEl, containerEl } = this;
    contentEl.empty();
    this.modalEl.addClass('tikz-editor-modal');
    setCssProps(containerEl, { '--dialog-width': '95vw', '--dialog-height': '90vh' });

    this.titleEl.setText('TikZ graphical editor');
    this.titleEl.addClass('texcore-tikz-modal-title');

    if (this.onSaveCallback) {
      const headerBtn = this.modalEl.createEl('button', {
        cls: 'tikz-header-save-btn',
        text: 'Update block'
      });
      headerBtn.onclick = () => this.handleInsertCode();
    }

    this.uiEl = contentEl.createDiv({ cls: 'tikz-editor-ui' });
    this.leftSidebarEl = this.uiEl.createDiv({ cls: 'left-sidebar' });
    const canvasAreaEl = this.uiEl.createDiv({ cls: 'canvas-area' });
    this.canvasContainerEl = canvasAreaEl.createDiv({ cls: 'canvas-grid-container' });
    this.rightSidebarEl = this.uiEl.createDiv({ cls: 'right-sidebar' });

    const installed = this.plugin.settings.installedTikzPackages || [];
    for (const pkg of AssetsManager.getRegistry()) {
      pkg.installed = installed.includes(pkg.name);
    }
    this.packages = [...AssetsManager.getRegistry()];

    this.boundDoc = this.modalEl.ownerDocument;
    this.boundDoc.addEventListener('keydown', this.handleKeyDown);
    this.boundDoc.addEventListener('keyup', this.handleKeyUp);

    const closeBtn = this.modalEl.querySelector<HTMLElement>('.modal-close-button');
    if (closeBtn) {
      closeBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      });
    }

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

    // Auto-open live TikZJax preview when custom passthrough statements exist
    this.livePreviewOpen = this.passthroughStatements.length > 0;

    this.historyManager.clear();
    this.saveHistoryState();

    this.leftSidebar = new LeftSidebar(this, this.leftSidebarEl);
    this.rightSidebar = new RightSidebar(this, this.rightSidebarEl);

    this.buildCanvasDOM();
    this.renderLeftSidebar();
    this.renderCanvas();
    this.renderRightSidebar();
    if (this.livePreviewOpen) {
      this.scheduleLivePreviewRender(100);
    }
  }

  onClose(): void {
    this.cleanupActivePan?.();
    this.canvasGrid?.dispose();
    if (this.livePreviewTimer !== null) {
      window.clearTimeout(this.livePreviewTimer);
      this.livePreviewTimer = null;
    }
    const { contentEl } = this;
    contentEl.empty();
    this.plugin.isTikzEditorOpen = false;
    if (this.boundDoc) {
      this.boundDoc.removeEventListener('keydown', this.handleKeyDown);
      this.boundDoc.removeEventListener('keyup', this.handleKeyUp);
      this.boundDoc = null;
    }
  }

  private buildCanvasDOM(): void {
    this.canvasContainerEl.empty();
    const canvasAreaEl = this.canvasContainerEl.parentElement || this.canvasContainerEl;
    canvasAreaEl
      .querySelectorAll('.tikz-canvas-controls, .tikz-modal-live-preview')
      .forEach(el => el.remove());

    const controls = canvasAreaEl.createDiv({ cls: 'tikz-canvas-controls' });

    const zoomOutBtn = controls.createEl('button', { title: 'Zoom out (Ctrl + -)' });
    setIcon(zoomOutBtn, 'zoom-out');
    zoomOutBtn.onclick = () => {
      const oldZoom = this.zoom;
      this.zoom = Math.max(this.zoom - 0.1, 0.3);
      const w = this.canvasContainerEl.clientWidth || 800;
      const h = this.canvasContainerEl.clientHeight || 600;
      const canvasX = (w / 2 - this.panX) / oldZoom;
      const canvasY = (h / 2 - this.panY) / oldZoom;
      this.panX = w / 2 - canvasX * this.zoom;
      this.panY = h / 2 - canvasY * this.zoom;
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
      const canvasX = (w / 2 - this.panX) / oldZoom;
      const canvasY = (h / 2 - this.panY) / oldZoom;
      this.panX = w / 2 - canvasX * this.zoom;
      this.panY = h / 2 - canvasY * this.zoom;
      zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
      this.updateWorkspaceTransform();
    };

    const resetBtn = controls.createEl('button', { title: 'Fit view (Ctrl + 0)' });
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

    controls.createDiv({ cls: 'divider' });

    const previewToggleBtn = controls.createEl('button', {
      cls: this.livePreviewOpen ? 'active' : '',
      title: 'Live TikZ preview'
    });
    setIcon(previewToggleBtn, 'eye');
    previewToggleBtn.onclick = () => this.toggleLivePreview();

    const exportBtn = controls.createEl('button', { title: 'Export SVG' });
    setIcon(exportBtn, 'download');
    exportBtn.onclick = () => void this.handleExportSvg();

    // Floating live TikZJax preview card (bottom-right of canvas)
    this.livePreviewCardEl = canvasAreaEl.createDiv({
      cls: `tikz-modal-live-preview${this.livePreviewOpen ? '' : ' texcore-hidden-block'}`
    });
    const lpHeader = this.livePreviewCardEl.createDiv({ cls: 'tikz-modal-live-preview-header' });
    lpHeader.createSpan({ text: 'Live TikZ preview' });
    const lpClose = lpHeader.createEl('button', { cls: 'close-btn', text: '×' });
    lpClose.onclick = () => this.toggleLivePreview();
    this.livePreviewBodyEl = this.livePreviewCardEl.createDiv({
      cls: 'tikz-modal-live-preview-body block-language-tikz'
    });

    // Workspace
    this.canvasWorkspaceEl = this.canvasContainerEl.createDiv({ cls: 'canvas-workspace' });
    this.canvasWorkspaceEl.addClass('texcore-tikz-workspace-origin');
    this.canvasWorkspaceEl.createDiv({ cls: 'grid-background' });

    const axisOverlay = activeDocument.createElementNS(SVG_NS, 'svg');
    axisOverlay.setAttribute('class', 'axis-overlay');
    axisOverlay.setAttribute('width', this.CANVAS_WIDTH.toString());
    axisOverlay.setAttribute('height', this.CANVAS_HEIGHT.toString());
    this.canvasWorkspaceEl.appendChild(axisOverlay);

    this.wiresOverlayEl = activeDocument.createElementNS(SVG_NS, 'svg');
    this.wiresOverlayEl.setAttribute('class', 'wires-overlay');
    this.wiresOverlayEl.setAttribute('width', this.CANVAS_WIDTH.toString());
    this.wiresOverlayEl.setAttribute('height', this.CANVAS_HEIGHT.toString());
    this.canvasWorkspaceEl.appendChild(this.wiresOverlayEl);

    this.canvasGrid = new CanvasGrid(
      this,
      this.canvasContainerEl,
      this.canvasWorkspaceEl,
      this.wiresOverlayEl
    );

    // Spacebar / Middle-click panning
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

          this.cleanupActivePan?.();
          const onMouseMove = (moveEvent: MouseEvent) => {
            if (!this.isPanning) return;
            this.panX = this.panStartPan.x + (moveEvent.clientX - this.panStartMouse.x);
            this.panY = this.panStartPan.y + (moveEvent.clientY - this.panStartMouse.y);
            this.updateWorkspaceTransform();
          };
          const cleanup = () => {
            this.isPanning = false;
            this.canvasContainerEl.removeClass('is-grabbing');
            if (this.isSpacePressed) this.canvasContainerEl.addClass('is-grab');
            activeDocument.removeEventListener('mousemove', onMouseMove);
            activeDocument.removeEventListener('mouseup', cleanup);
            this.cleanupActivePan = null;
          };
          this.cleanupActivePan = cleanup;
          activeDocument.addEventListener('mousemove', onMouseMove);
          activeDocument.addEventListener('mouseup', cleanup);
        }
      },
      true
    );

    // Wheel pan / Ctrl+Wheel zoom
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
          const newZoom =
            e.deltaY < 0 ? Math.min(this.zoom + 0.05, 3.0) : Math.max(this.zoom - 0.05, 0.3);
          if (newZoom !== oldZoom) {
            const rect = this.canvasContainerEl.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const canvasX = (mouseX - this.panX) / oldZoom;
            const canvasY = (mouseY - this.panY) / oldZoom;
            this.zoom = newZoom;
            this.panX = mouseX - canvasX * newZoom;
            this.panY = mouseY - canvasY * newZoom;
            const label = this.contentEl.querySelector('.zoom-label');
            if (label) label.textContent = `${Math.round(this.zoom * 100)}%`;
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

    window.setTimeout(() => this.resetView(), 0);
  }
}
