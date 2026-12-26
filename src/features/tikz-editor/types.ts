import type LatexReferencer from '../../main';

export type EditorTool =
  'select' | 'wire' | 'polyline' | 'curve' | 'rect' | 'circle' | 'text' | 'erase';

export type SnappingMode = 'grid' | 'half' | 'quarter' | 'none';

export type LineStyleType = 'solid' | 'dashed' | 'dotted' | 'dashdotted' | 'double' | 'crossed';

export type ArrowEndStyle = 'none' | 'end' | 'start' | 'both' | 'measure' | 'bar-end';

export type ArrowHeadType = 'stealth' | 'latex' | 'standard' | 'triangle';

export type LabelPosition =
  | 'center'
  | 'above'
  | 'below'
  | 'left'
  | 'right'
  | 'above left'
  | 'above right'
  | 'below left'
  | 'below right';

export interface EditorElementStyle {
  bold: boolean;
  italic: boolean;
  math: boolean;
  color: string;
  rawColor?: string;
  fontSize: number; // in pt
  thickness?: number; // line width in pt
  lineStyle?: LineStyleType;
  arrowStyle?: boolean; // kept synced with arrowEnd
  arrowEnd?: ArrowEndStyle;
  arrowHead?: ArrowHeadType;
  fillColor?: string;
  rawFillColor?: string;
  fillOpacity?: number;
  strokeNone?: boolean; // true for pure \fill without \draw/\filldraw
  labelPosition?: LabelPosition;
  labelOffsetPt?: number;
  labelPosRatio?: number; // 0..1 along wire, default 0.5
  bendAngle?: number; // degrees for curved wire: + bend left, - bend right
  orthogonalDir?: 'vh' | 'hv'; // |- vs -|
  cornerRadiusPt?: number; // rounded corners on rectangles / boxed nodes
  nodeBoxed?: boolean; // draw border on text nodes
  flipHatch?: boolean; // hatch side on Wall / Ceiling support
  gridStep?: number; // step in TikZ units for Grid block
  bracketDirection?: 'right' | 'left';
  bracketAmplitude?: number;
}

export interface EditorElement {
  id: string;
  type: string; // 'text' | 'wire' | 'polyline' | 'component'
  name: string; // Display name
  x: number; // canvas px
  y: number;
  x2?: number; // for wire/line
  y2?: number;
  points?: { x: number; y: number }[]; // canvas px vertices for type === 'polyline'
  closed?: boolean; // -- cycle for polyline
  width?: number; // TikZ units for resizable 2D shapes
  height?: number; // TikZ units
  startAngle?: number; // degrees for Arc / Angle
  endAngle?: number; // degrees for Arc / Angle
  label: string;
  rotation: number; // in degrees
  style: EditorElementStyle;
  svgMarkup: string; // Inline SVG markup for display
  tikzCommand: string; // TikZ / CircuiTikZ source snippet
  radius?: number; // Radius in pt for node/circle/arc components
}

export interface ComponentTemplate {
  name: string;
  type: string; // 'text' | 'wire' | 'polyline' | 'component'
  category: string;
  svgMarkup: string;
  tikzCommand: string; // Template command, e.g. "\draw ({x}, {y}) to[R, l={label}] ({x2}, {y2});"
}

export interface TikzPackage {
  name: string; // e.g. 'circuitikz'
  displayName: string;
  installed: boolean;
  components: ComponentTemplate[];
}

export interface SelectedVertex {
  elementId: string;
  vertex: 'center' | 'start' | 'end' | number;
}

export interface TikzEditorContext {
  // State getters
  getElements(): EditorElement[];
  setElements(elements: EditorElement[]): void;
  getActiveTool(): EditorTool;
  getActiveWireStyle(): LineStyleType;
  setActiveWireStyle(style: LineStyleType): void;
  getActiveTemplate(): ComponentTemplate | null;
  getSelectedVertices(): SelectedVertex[];
  setSelectedVertices(vertices: SelectedVertex[]): void;
  isSnapToGrid(): boolean;
  isHalfGrid(): boolean;
  getSnappingMode(): SnappingMode;
  getSnapStepPx(): number;
  getPictureOptions(): string;
  getPassthroughStatements(): string[];
  setPassthroughStatements(stmts: string[]): void;
  isLivePreviewOpen(): boolean;
  toggleLivePreview(): void;
  getZoom(): number;
  setZoom(zoom: number): void;
  getPan(): { x: number; y: number };
  setPan(x: number, y: number): void;
  resetView(): void;
  getSearchQuery(): string;
  setSearchQuery(query: string): void;
  isShowPackageManager(): boolean;
  setShowPackageManager(show: boolean): void;
  getPackages(): TikzPackage[];
  getInstallingPackage(): string | null;
  getPinnedComponents(): string[];
  setPinnedComponents(pinned: string[]): void;
  getActiveTab(): 'edit' | 'code';
  getEditableCode(): string;
  setEditableCode(code: string): void;
  isCodeDirty(): boolean;
  setCodeDirty(dirty: boolean): void;
  getOnSaveCallback(): ((newSource: string) => void) | undefined;
  getPlugin(): LatexReferencer;

  // Constants / config
  PX_PER_UNIT: number;
  ORIGIN_X: number;
  ORIGIN_Y: number;
  CANVAS_WIDTH: number;
  CANVAS_HEIGHT: number;
  DEFAULT_STYLE: EditorElementStyle;

  // Coordinate conversion helpers
  toCanvasX(x: number): number;
  toCanvasY(y: number): number;
  fromCanvasX(x: number): number;
  fromCanvasY(y: number): number;
  createId(): string;

  // Operations
  saveHistoryState(): void;
  handleUndo(): void;
  handleRedo(): void;
  updateHistoryButtons(): void;
  handleSelectVertices(vertices: SelectedVertex[]): void;
  handleAddElement(elem: Omit<EditorElement, 'id'>): EditorElement;
  handleUpdateElementPosition(
    id: string,
    x: number,
    y: number,
    x2?: number,
    y2?: number,
    saveHistory?: boolean
  ): void;
  handleUpdateElement(updated: EditorElement, saveHistory?: boolean): void;
  handleUpdateElements(updatedElements: EditorElement[], saveHistory?: boolean): void;
  handleDeleteElement(id: string): void;
  handleDeleteElements(ids: string[]): void;
  handleSelectTool(tool: EditorTool): void;
  handleSelectTemplate(template: ComponentTemplate): void;
  generateTikzSource(): string;
  handleCopyCode(): void;
  handleInsertCode(): void;
  handleInstallPackage(pkgName: string): Promise<void>;
  handleUninstallPackage(pkgName: string): Promise<void>;

  // CAD manipulation operations
  alignSelected(mode: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'): void;
  distributeSelected(axis: 'horizontal' | 'vertical'): void;
  flipSelected(axis: 'horizontal' | 'vertical'): void;
  rotateSelected90(dir: 'cw' | 'ccw'): void;
  reorderSelected(action: 'front' | 'back' | 'forward' | 'backward'): void;
  repeatSelected(count: number, dxUnits: number, dyUnits: number): void;

  // View triggers
  renderLeftSidebar(): void;
  renderCanvas(): void;
  renderRightSidebar(): void;

  // State mutations
  toggleSnapToGrid(): void;
  toggleHalfGrid(): void;
  togglePackageManager(): void;
  switchTab(tab: 'edit' | 'code'): void;
  setSnappingMode(mode: SnappingMode): void;
}
