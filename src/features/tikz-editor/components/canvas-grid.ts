import {
  type EditorElement,
  type LabelPosition,
  type SelectedVertex,
  type TikzEditorContext
} from '../types';
import { AssetsManager } from '../assets-manager';
import { TikzTextRenderer } from '../utils/tikz-text-renderer';
import { setCssProps } from '../../../utils/obsidian';
import {
  appendArrowHead,
  appendEndBar,
  buildCoilPathD,
  buildDamperPaths,
  buildSnakePathD,
  buildWallHatchLinesD,
  buildZigzagPathD,
  getArcPathD,
  getCurvedWireGeometry,
  getDirectionalLabelOffset,
  getStrokeDashArray,
  resolveCanvasFill
} from '../utils/canvas-shapes-renderer';
import {
  constrainAngle,
  findMagneticSnapPoint,
  getElementBounds,
  segmentIntersectsRect
} from '../utils/transform-tools';
import {
  PT_PER_CM,
  RESIZABLE_SHAPE_NAMES,
  SPECIAL_WIRE_NAMES,
  SVG_NS,
  resolveArrowEndStyle
} from '../constants';

export class CanvasGrid {
  private dragStartCoords: { x: number; y: number } | null = null;
  private dragInitialState: EditorElement[] = [];
  private wireStart: { x: number; y: number } | null = null;
  private wireCurrent: { x: number; y: number } | null = null;
  private shapeDragStart: { x: number; y: number } | null = null;
  private shapeDragCurrent: { x: number; y: number } | null = null;
  private polylineDraft: { x: number; y: number }[] = [];
  private polylineCursor: { x: number; y: number } | null = null;
  private snapIndicator: { x: number; y: number } | null = null;
  private lassoStart: { x: number; y: number } | null = null;
  private lassoCurrent: { x: number; y: number } | null = null;
  private textRenderer: TikzTextRenderer;
  private editingElementId: string | null = null;
  private hudEl: HTMLDivElement | null = null;
  private cleanupActiveDrag: (() => void) | null = null;

  public dispose(): void {
    this.cleanupActiveDrag?.();
    this.cleanupActiveDrag = null;
  }

  private registerDragListeners(
    onMouseMove: (moveEvent: MouseEvent) => void,
    onMouseUpExtra?: () => void
  ): void {
    this.cleanupActiveDrag?.();
    const onMouseUp = () => {
      onMouseUpExtra?.();
      this.cleanupActiveDrag?.();
    };
    activeDocument.addEventListener('mousemove', onMouseMove);
    activeDocument.addEventListener('mouseup', onMouseUp);
    this.cleanupActiveDrag = () => {
      activeDocument.removeEventListener('mousemove', onMouseMove);
      activeDocument.removeEventListener('mouseup', onMouseUp);
      this.cleanupActiveDrag = null;
    };
  }

  constructor(
    private context: TikzEditorContext,
    private containerEl: HTMLElement,
    private workspaceEl: HTMLDivElement,
    private wiresOverlayEl: SVGElement
  ) {
    this.textRenderer = new TikzTextRenderer(this.context.getPlugin(), this.context.PX_PER_UNIT);
    this.workspaceEl.addEventListener('mousedown', e => this.handleCanvasMouseDown(e));
    this.workspaceEl.addEventListener('mousemove', e => this.handleHoverMove(e));
    this.workspaceEl.addEventListener('dblclick', e => this.handleCanvasDblClick(e));

    const parent = this.containerEl.parentElement ?? this.containerEl;
    parent.querySelectorAll('.tikz-coord-hud').forEach(el => el.remove());
    this.hudEl = parent.createDiv({ cls: 'tikz-coord-hud' });
    this.hudEl.textContent = '(0.00, 0.00)';
  }

  public startEditing(id: string | null): void {
    this.editingElementId = id;
    this.renderPlacedElements();
  }

  public isEditing(): boolean {
    return this.editingElementId !== null;
  }

  public hasActivePolyline(): boolean {
    return this.polylineDraft.length > 0;
  }

  public cancelActiveDrafts(): void {
    this.polylineDraft = [];
    this.polylineCursor = null;
    this.wireStart = null;
    this.wireCurrent = null;
    this.shapeDragStart = null;
    this.shapeDragCurrent = null;
    this.snapIndicator = null;
    this.renderWires();
  }

  public commitActivePolyline(closed = false): void {
    if (this.polylineDraft.length < 2) {
      this.cancelActiveDrafts();
      return;
    }
    const pts = [...this.polylineDraft];
    const avgX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const avgY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const wireStyle = this.context.getActiveWireStyle();
    this.polylineDraft = [];
    this.polylineCursor = null;
    this.context.handleAddElement({
      type: 'polyline',
      name: closed ? 'Polygon' : 'Polyline',
      x: avgX,
      y: avgY,
      points: pts,
      closed,
      label: '',
      rotation: 0,
      style: {
        ...this.context.DEFAULT_STYLE,
        lineStyle: wireStyle
      },
      svgMarkup: AssetsManager.getWireSvgMarkup(wireStyle),
      tikzCommand: ''
    });
  }

  public ptToCanvasPx(pt: number): number {
    return pt * (this.context.PX_PER_UNIT / PT_PER_CM);
  }

  public renderTextWithMath(
    container: HTMLElement,
    text: string,
    fontSizePtOrPx: number,
    color?: string
  ): void {
    const pt =
      fontSizePtOrPx > 28
        ? Math.round(fontSizePtOrPx * (PT_PER_CM / this.context.PX_PER_UNIT))
        : fontSizePtOrPx;
    void this.textRenderer.renderTextOrMath(container, text, pt, color);
  }

  private updateHud(text: string): void {
    if (this.hudEl) {
      this.hudEl.textContent = text;
    }
  }

  private formatCoordsHud(x: number, y: number, extra?: string): string {
    const ux = this.context.fromCanvasX(x).toFixed(2);
    const uy = this.context.fromCanvasY(y).toFixed(2);
    return extra ? `(${ux}, ${uy}) · ${extra}` : `(${ux}, ${uy})`;
  }

  public getBracketGeometry(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    direction: 'right' | 'left' = 'right',
    amplitude = 16
  ): { pathD: string; cuspX: number; cuspY: number; normalX: number; normalY: number } {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) {
      return { pathD: '', cuspX: x1, cuspY: y1, normalX: 1, normalY: 0 };
    }

    const ux = dx / len;
    const uy = dy / len;

    const isVertical = Math.abs(dy) >= Math.abs(dx);
    let nx = dy / len;
    let ny = -dx / len;

    if (isVertical) {
      if (direction === 'right' && nx < 0) {
        nx = -nx;
        ny = -ny;
      } else if (direction === 'left' && nx > 0) {
        nx = -nx;
        ny = -ny;
      }
    } else {
      if (direction === 'right' && ny < 0) {
        nx = -nx;
        ny = -ny;
      } else if (direction === 'left' && ny > 0) {
        nx = -nx;
        ny = -ny;
      }
    }

    const amp = amplitude;
    const r = Math.min(16, len / 6);
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;

    const cuspX = midX + nx * amp;
    const cuspY = midY + ny * amp;

    const p1x = x1 + ux * r + nx * (amp * 0.5);
    const p1y = y1 + uy * r + ny * (amp * 0.5);
    const p2x = midX - ux * r + nx * (amp * 0.5);
    const p2y = midY - uy * r + ny * (amp * 0.5);
    const p4x = midX + ux * r + nx * (amp * 0.5);
    const p4y = midY + uy * r + ny * (amp * 0.5);
    const p5x = x2 - ux * r + nx * (amp * 0.5);
    const p5y = y2 - uy * r + ny * (amp * 0.5);

    const cp0_1x = x1 + nx * (amp * 0.1);
    const cp0_1y = y1 + ny * (amp * 0.1);
    const cp0_2x = x1 + ux * (r * 0.5) + nx * (amp * 0.5);
    const cp0_2y = y1 + uy * (r * 0.5) + ny * (amp * 0.5);

    const cp1_1x = midX - ux * (r * 0.5) + nx * (amp * 0.5);
    const cp1_1y = midY - uy * (r * 0.5) + ny * (amp * 0.5);
    const cp1_2x = midX - ux * (r * 0.2) + nx * (amp * 0.95);
    const cp1_2y = midY - uy * (r * 0.2) + ny * (amp * 0.95);

    const cp2_1x = midX + ux * (r * 0.2) + nx * (amp * 0.95);
    const cp2_1y = midY + uy * (r * 0.2) + ny * (amp * 0.95);
    const cp2_2x = midX + ux * (r * 0.5) + nx * (amp * 0.5);
    const cp2_2y = midY + uy * (r * 0.5) + ny * (amp * 0.5);

    const cp3_1x = x2 - ux * (r * 0.5) + nx * (amp * 0.5);
    const cp3_1y = y2 - uy * (r * 0.5) + ny * (amp * 0.5);
    const cp3_2x = x2 + nx * (amp * 0.1);
    const cp3_2y = y2 + ny * (amp * 0.1);

    const pathD = [
      `M ${x1} ${y1}`,
      `C ${cp0_1x} ${cp0_1y}, ${cp0_2x} ${cp0_2y}, ${p1x} ${p1y}`,
      `L ${p2x} ${p2y}`,
      `C ${cp1_1x} ${cp1_1y}, ${cp1_2x} ${cp1_2y}, ${cuspX} ${cuspY}`,
      `C ${cp2_1x} ${cp2_1y}, ${cp2_2x} ${cp2_2y}, ${p4x} ${p4y}`,
      `L ${p5x} ${p5y}`,
      `C ${cp3_1x} ${cp3_1y}, ${cp3_2x} ${cp3_2y}, ${x2} ${y2}`
    ].join(' ');

    return { pathD, cuspX, cuspY, normalX: nx, normalY: ny };
  }

  public render(): void {
    const gridBg = this.workspaceEl.querySelector('.grid-background');
    if (gridBg) {
      const mode = this.context.getSnappingMode();
      gridBg.className = `grid-background${mode === 'half' ? ' half-grid' : mode === 'quarter' ? ' quarter-grid' : ''}`;
    }

    this.renderAxes();
    this.renderWires();
    this.renderPlacedElements();
  }

  private renderAxes(): void {
    const axisOverlay = this.workspaceEl.querySelector('.axis-overlay');
    if (!axisOverlay || axisOverlay.childNodes.length > 0) return;

    const lineX = activeDocument.createElementNS(SVG_NS, 'line');
    lineX.setAttribute('x1', '0');
    lineX.setAttribute('y1', this.context.ORIGIN_Y.toString());
    lineX.setAttribute('x2', this.context.CANVAS_WIDTH.toString());
    lineX.setAttribute('y2', this.context.ORIGIN_Y.toString());
    axisOverlay.appendChild(lineX);

    const lineY = activeDocument.createElementNS(SVG_NS, 'line');
    lineY.setAttribute('x1', this.context.ORIGIN_X.toString());
    lineY.setAttribute('y1', '0');
    lineY.setAttribute('x2', this.context.ORIGIN_X.toString());
    lineY.setAttribute('y2', this.context.CANVAS_HEIGHT.toString());
    axisOverlay.appendChild(lineY);

    for (let x = -20; x <= 20; x++) {
      const text = activeDocument.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', (this.context.ORIGIN_X + x * this.context.PX_PER_UNIT).toString());
      text.setAttribute('y', (this.context.ORIGIN_Y + 18).toString());
      text.textContent = x.toString();
      axisOverlay.appendChild(text);
    }

    for (let y = -20; y <= 20; y++) {
      if (y !== 0) {
        const text = activeDocument.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', (this.context.ORIGIN_X - 12).toString());
        text.setAttribute(
          'y',
          (this.context.ORIGIN_Y - y * this.context.PX_PER_UNIT + 4).toString()
        );
        text.textContent = y.toString();
        axisOverlay.appendChild(text);
      }
    }
  }

  private appendSvgLabel(
    group: SVGElement,
    x: number,
    y: number,
    elem: EditorElement,
    pos?: LabelPosition,
    offsetPx = 6
  ): void {
    if (!elem.label) return;
    const off = getDirectionalLabelOffset(pos, offsetPx, 0);
    const lx = x + off.dx;
    const ly = y + off.dy;
    const fontSizePx = this.ptToCanvasPx(elem.style.fontSize);

    const foreign = activeDocument.createElementNS(SVG_NS, 'foreignObject');
    const w = 220;
    const h = 44;
    const fx = off.align === 'right' ? lx : off.align === 'left' ? lx - w : lx - w / 2;
    foreign.setAttribute('x', fx.toString());
    foreign.setAttribute('y', (ly - h / 2).toString());
    foreign.setAttribute('width', w.toString());
    foreign.setAttribute('height', h.toString());
    foreign.classList.add('texcore-tikz-foreign');

    const div = activeDocument.createElement('div');
    const alignCls =
      off.align === 'right' ? 'is-right' : off.align === 'left' ? 'is-left' : 'is-center';
    div.className = `texcore-tikz-label-box ${alignCls}`;
    setCssProps(div, {
      'font-size': `${fontSizePx}px`,
      'font-weight': elem.style.bold ? 'bold' : 'normal',
      'font-style': elem.style.italic ? 'italic' : 'normal',
      color: elem.style.color || 'var(--text-normal)'
    });

    this.renderTextWithMath(div, elem.label, fontSizePx, elem.style.color);
    foreign.appendChild(div);
    group.appendChild(foreign);
  }

  private promptInlineLabelEdit(elem: EditorElement): void {
    this.context.handleSelectVertices(
      elem.type === 'wire'
        ? [
            { elementId: elem.id, vertex: 'start' },
            { elementId: elem.id, vertex: 'end' }
          ]
        : [{ elementId: elem.id, vertex: 'center' }]
    );
    this.context.renderRightSidebar();
    window.setTimeout(() => {
      const input = this.containerEl
        .closest('.tikz-editor-ui')
        ?.querySelector('#label-input') as HTMLInputElement | null;
      if (input) {
        input.focus();
        input.select();
      }
    }, 10);
  }

  private renderLineEnds(
    group: SVGElement,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    elem: EditorElement,
    strokeColor: string,
    startAngleOverride?: number,
    endAngleOverride?: number
  ): void {
    const endStyle = resolveArrowEndStyle(elem);
    if (endStyle === 'none') return;

    const endAng = endAngleOverride ?? Math.atan2(y2 - y1, x2 - x1);
    const startAng =
      startAngleOverride !== undefined
        ? startAngleOverride + Math.PI
        : Math.atan2(y1 - y2, x1 - x2);
    const headLen = Math.min(11, Math.max(7, (elem.style.thickness ?? 1.0) * 6));

    if (
      endStyle === 'end' ||
      endStyle === 'both' ||
      endStyle === 'measure' ||
      endStyle === 'bar-end'
    ) {
      appendArrowHead(group, x2, y2, endAng, strokeColor, headLen, endStyle === 'measure');
    }
    if (endStyle === 'start' || endStyle === 'both' || endStyle === 'measure') {
      appendArrowHead(group, x1, y1, startAng, strokeColor, headLen, endStyle === 'measure');
    }
    if (endStyle === 'bar-end') {
      appendEndBar(group, x1, y1, startAng, strokeColor, 7);
    }
  }

  private applyStrokeStyleToSvg(
    el: SVGElement,
    strokeColor: string,
    thickness: number,
    lineStyle?: string
  ): void {
    el.setAttribute('stroke', strokeColor);
    el.setAttribute('stroke-width', thickness.toString());
    const dash = getStrokeDashArray(lineStyle);
    if (dash) {
      el.setAttribute('stroke-dasharray', dash);
    }
  }

  public renderWires(): void {
    this.wiresOverlayEl.replaceChildren();
    const selectedVertices = this.context.getSelectedVertices();
    const elements = this.context.getElements();

    elements.forEach(elem => {
      if (elem.type === 'polyline' && elem.points && elem.points.length >= 2) {
        this.renderPolyline(elem, selectedVertices);
        return;
      }
      if (elem.type !== 'wire' || elem.x2 === undefined || elem.y2 === undefined) return;

      const isSelected = selectedVertices.some(v => v.elementId === elem.id);
      const strokeColor = isSelected
        ? 'var(--text-accent)'
        : elem.style.color || 'var(--text-normal)';
      const thickness = elem.style.thickness ?? 1.0;

      const group = activeDocument.createElementNS(SVG_NS, 'g');
      group.setAttribute('class', `wire-group${isSelected ? ' selected' : ''}`);
      group.addEventListener('mousedown', e => this.handleElementMouseDown(e, elem));
      group.addEventListener('dblclick', e => {
        e.stopPropagation();
        this.promptInlineLabelEdit(elem);
      });

      const isBracket =
        elem.name === 'Right bracket' ||
        elem.name === 'Left bracket' ||
        elem.name.toLowerCase().includes('bracket');

      if (isBracket) {
        const dir =
          elem.style.bracketDirection ?? (elem.name === 'Left bracket' ? 'left' : 'right');
        const amp = elem.style.bracketAmplitude ?? 16;
        const geom = this.getBracketGeometry(elem.x, elem.y, elem.x2, elem.y2, dir, amp);

        const pathClick = activeDocument.createElementNS(SVG_NS, 'path');
        pathClick.setAttribute('d', geom.pathD);
        pathClick.setAttribute('stroke', 'transparent');
        pathClick.setAttribute('stroke-width', '16');
        pathClick.setAttribute('fill', 'none');
        pathClick.classList.add('texcore-tikz-pointer');
        group.appendChild(pathClick);

        const path = activeDocument.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', geom.pathD);
        path.setAttribute('stroke', strokeColor);
        path.setAttribute('stroke-width', (elem.style.thickness ?? 1.5).toString());
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-linecap', 'round');
        group.appendChild(path);

        if (elem.label) {
          const isRight = geom.normalX >= 0;
          const pos: LabelPosition = isRight ? 'right' : 'left';
          this.appendSvgLabel(
            group,
            geom.cuspX + geom.normalX * 6,
            geom.cuspY + geom.normalY * 6,
            elem,
            pos,
            4
          );
        }
      } else if (elem.name === 'Curved wire' || elem.name === 'Curved arrow') {
        const geom = getCurvedWireGeometry(
          elem.x,
          elem.y,
          elem.x2,
          elem.y2,
          elem.style.bendAngle ?? 30
        );
        const hit = activeDocument.createElementNS(SVG_NS, 'path');
        hit.setAttribute('d', geom.pathD);
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('stroke-width', '14');
        hit.setAttribute('fill', 'none');
        hit.classList.add('texcore-tikz-pointer');
        group.appendChild(hit);

        const curve = activeDocument.createElementNS(SVG_NS, 'path');
        curve.setAttribute('d', geom.pathD);
        curve.setAttribute('fill', 'none');
        this.applyStrokeStyleToSvg(curve, strokeColor, thickness, elem.style.lineStyle);
        group.appendChild(curve);

        this.renderLineEnds(
          group,
          elem.x,
          elem.y,
          elem.x2,
          elem.y2,
          elem,
          strokeColor,
          geom.startAngle,
          geom.endAngle
        );

        if (elem.label) {
          this.appendSvgLabel(
            group,
            geom.midX,
            geom.midY,
            elem,
            elem.style.labelPosition ?? 'above',
            this.ptToCanvasPx(elem.style.labelOffsetPt ?? 2)
          );
        }

        if (isSelected) {
          const bendHandle = this.makeHandleCircle(
            geom.midX,
            geom.midY,
            'texcore-tikz-bend-handle'
          );
          bendHandle.addEventListener('mousedown', e => this.handleBendHandleMouseDown(e, elem));
          group.appendChild(bendHandle);
        }
      } else if (elem.name === 'Orthogonal wire') {
        const cornerX = elem.style.orthogonalDir === 'hv' ? elem.x2 : elem.x;
        const cornerY = elem.style.orthogonalDir === 'hv' ? elem.y : elem.y2;
        const d = `M ${elem.x} ${elem.y} L ${cornerX} ${cornerY} L ${elem.x2} ${elem.y2}`;

        const hit = activeDocument.createElementNS(SVG_NS, 'path');
        hit.setAttribute('d', d);
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('stroke-width', '14');
        hit.setAttribute('fill', 'none');
        hit.classList.add('texcore-tikz-pointer');
        group.appendChild(hit);

        const path = activeDocument.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        this.applyStrokeStyleToSvg(path, strokeColor, thickness, elem.style.lineStyle);
        group.appendChild(path);

        this.renderLineEnds(
          group,
          elem.x,
          elem.y,
          elem.x2,
          elem.y2,
          elem,
          strokeColor,
          Math.atan2(cornerY - elem.y, cornerX - elem.x),
          Math.atan2(elem.y2 - cornerY, elem.x2 - cornerX)
        );
        if (elem.label) {
          this.appendSvgLabel(
            group,
            cornerX,
            cornerY,
            elem,
            elem.style.labelPosition ?? 'above',
            4
          );
        }
      } else if (
        elem.name === 'Spring (Coil)' ||
        elem.name === 'Spring (Zigzag)' ||
        elem.name === 'Wave'
      ) {
        const d =
          elem.name === 'Spring (Coil)'
            ? buildCoilPathD(elem.x, elem.y, elem.x2, elem.y2)
            : elem.name === 'Spring (Zigzag)'
              ? buildZigzagPathD(elem.x, elem.y, elem.x2, elem.y2)
              : buildSnakePathD(elem.x, elem.y, elem.x2, elem.y2);

        const hit = activeDocument.createElementNS(SVG_NS, 'line');
        hit.setAttribute('x1', elem.x.toString());
        hit.setAttribute('y1', elem.y.toString());
        hit.setAttribute('x2', elem.x2.toString());
        hit.setAttribute('y2', elem.y2.toString());
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('stroke-width', '18');
        hit.classList.add('texcore-tikz-pointer');
        group.appendChild(hit);

        const path = activeDocument.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('stroke-linecap', 'round');
        this.applyStrokeStyleToSvg(
          path,
          strokeColor,
          Math.max(1.2, thickness),
          elem.style.lineStyle
        );
        group.appendChild(path);

        if (elem.label) {
          this.appendSvgLabel(
            group,
            (elem.x + elem.x2) / 2,
            (elem.y + elem.y2) / 2,
            elem,
            elem.style.labelPosition ?? 'above',
            10
          );
        }
      } else if (elem.name === 'Wall / support') {
        const hit = activeDocument.createElementNS(SVG_NS, 'line');
        hit.setAttribute('x1', elem.x.toString());
        hit.setAttribute('y1', elem.y.toString());
        hit.setAttribute('x2', elem.x2.toString());
        hit.setAttribute('y2', elem.y2.toString());
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('stroke-width', '18');
        hit.classList.add('texcore-tikz-pointer');
        group.appendChild(hit);

        const beam = activeDocument.createElementNS(SVG_NS, 'line');
        beam.setAttribute('x1', elem.x.toString());
        beam.setAttribute('y1', elem.y.toString());
        beam.setAttribute('x2', elem.x2.toString());
        beam.setAttribute('y2', elem.y2.toString());
        beam.setAttribute('stroke', strokeColor);
        beam.setAttribute('stroke-width', Math.max(2, thickness).toString());
        group.appendChild(beam);

        const hatchD = buildWallHatchLinesD(elem.x, elem.y, elem.x2, elem.y2, elem.style.flipHatch);
        if (hatchD) {
          const hatch = activeDocument.createElementNS(SVG_NS, 'path');
          hatch.setAttribute('d', hatchD);
          hatch.setAttribute('stroke', strokeColor);
          hatch.setAttribute('stroke-width', '1.1');
          group.appendChild(hatch);
        }
      } else if (elem.name === 'Damper') {
        const { pistonD, cylinderD } = buildDamperPaths(elem.x, elem.y, elem.x2, elem.y2);
        const hit = activeDocument.createElementNS(SVG_NS, 'line');
        hit.setAttribute('x1', elem.x.toString());
        hit.setAttribute('y1', elem.y.toString());
        hit.setAttribute('x2', elem.x2.toString());
        hit.setAttribute('y2', elem.y2.toString());
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('stroke-width', '22');
        hit.classList.add('texcore-tikz-pointer');
        group.appendChild(hit);

        for (const dStr of [pistonD, cylinderD]) {
          if (!dStr) continue;
          const p = activeDocument.createElementNS(SVG_NS, 'path');
          p.setAttribute('d', dStr);
          p.setAttribute('fill', 'none');
          p.setAttribute('stroke', strokeColor);
          p.setAttribute('stroke-width', Math.max(1.4, thickness).toString());
          group.appendChild(p);
        }
        if (elem.label) {
          this.appendSvgLabel(
            group,
            (elem.x + elem.x2) / 2,
            (elem.y + elem.y2) / 2,
            elem,
            elem.style.labelPosition ?? 'above',
            14
          );
        }
      } else if (elem.name === 'Coordinate axes') {
        const xAxis = activeDocument.createElementNS(SVG_NS, 'line');
        xAxis.setAttribute('x1', elem.x.toString());
        xAxis.setAttribute('y1', elem.y.toString());
        xAxis.setAttribute('x2', elem.x2.toString());
        xAxis.setAttribute('y2', elem.y.toString());
        xAxis.setAttribute('stroke', strokeColor);
        xAxis.setAttribute('stroke-width', Math.max(1.4, thickness).toString());
        group.appendChild(xAxis);
        appendArrowHead(group, elem.x2, elem.y, elem.x2 >= elem.x ? 0 : Math.PI, strokeColor, 9);

        const yAxis = activeDocument.createElementNS(SVG_NS, 'line');
        yAxis.setAttribute('x1', elem.x.toString());
        yAxis.setAttribute('y1', elem.y.toString());
        yAxis.setAttribute('x2', elem.x.toString());
        yAxis.setAttribute('y2', elem.y2.toString());
        yAxis.setAttribute('stroke', strokeColor);
        yAxis.setAttribute('stroke-width', Math.max(1.4, thickness).toString());
        group.appendChild(yAxis);
        appendArrowHead(
          group,
          elem.x,
          elem.y2,
          elem.y2 <= elem.y ? -Math.PI / 2 : Math.PI / 2,
          strokeColor,
          9
        );
      } else {
        const lineClick = activeDocument.createElementNS(SVG_NS, 'line');
        lineClick.setAttribute('x1', elem.x.toString());
        lineClick.setAttribute('y1', elem.y.toString());
        lineClick.setAttribute('x2', elem.x2.toString());
        lineClick.setAttribute('y2', elem.y2.toString());
        lineClick.setAttribute('stroke', 'transparent');
        lineClick.setAttribute('stroke-width', '12');
        lineClick.classList.add('texcore-tikz-pointer');
        group.appendChild(lineClick);

        const isBasicWire = !elem.name || SPECIAL_WIRE_NAMES.has(elem.name);
        if (isBasicWire) {
          if (elem.style.lineStyle === 'crossed') {
            const dx = elem.x2 - elem.x;
            const dy = elem.y2 - elem.y;
            const len = Math.hypot(dx, dy);
            if (len > 0) {
              const path = activeDocument.createElementNS(SVG_NS, 'path');
              const ux = dx / len;
              const uy = dy / len;
              const vx = -uy;
              const vy = ux;
              const crossSize = Math.max(3.5, 3 * thickness);
              const d1x = (ux + vx) * crossSize * 0.7071;
              const d1y = (uy + vy) * crossSize * 0.7071;
              const d2x = (ux - vx) * crossSize * 0.7071;
              const d2y = (uy - vy) * crossSize * 0.7071;

              const step = 8;
              let pathData = '';
              const count = Math.max(1, Math.floor(len / step));
              for (let i = 0; i <= count; i++) {
                const d = (i / count) * len;
                const cx = elem.x + ux * d;
                const cy = elem.y + uy * d;
                pathData += `M ${cx - d1x} ${cy - d1y} L ${cx + d1x} ${cy + d1y} `;
                pathData += `M ${cx - d2x} ${cy - d2y} L ${cx + d2x} ${cy + d2y} `;
              }
              path.setAttribute('d', pathData.trim());
              path.setAttribute('stroke', strokeColor);
              path.setAttribute('stroke-width', (elem.style.thickness ?? 1.5).toString());
              path.setAttribute('stroke-linecap', 'round');
              group.appendChild(path);
            }
          } else if (elem.style.lineStyle === 'double') {
            const dx = elem.x2 - elem.x;
            const dy = elem.y2 - elem.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = (-dy / len) * 2.2;
            const ny = (dx / len) * 2.2;
            for (const s of [-1, 1]) {
              const l = activeDocument.createElementNS(SVG_NS, 'line');
              l.setAttribute('x1', (elem.x + nx * s).toString());
              l.setAttribute('y1', (elem.y + ny * s).toString());
              l.setAttribute('x2', (elem.x2 + nx * s).toString());
              l.setAttribute('y2', (elem.y2 + ny * s).toString());
              l.setAttribute('stroke', strokeColor);
              l.setAttribute('stroke-width', Math.max(1, thickness * 0.85).toString());
              group.appendChild(l);
            }
          } else {
            const line = activeDocument.createElementNS(SVG_NS, 'line');
            line.setAttribute('x1', elem.x.toString());
            line.setAttribute('y1', elem.y.toString());
            line.setAttribute('x2', elem.x2.toString());
            line.setAttribute('y2', elem.y2.toString());
            this.applyStrokeStyleToSvg(
              line,
              strokeColor,
              thickness,
              elem.name === 'Dashed Wire' ? 'dashed' : elem.style.lineStyle
            );
            group.appendChild(line);
          }

          this.renderLineEnds(group, elem.x, elem.y, elem.x2, elem.y2, elem, strokeColor);

          // Render inline path labels on ALL basic wires/arrows!
          if (elem.label) {
            const ratio = elem.style.labelPosRatio ?? 0.5;
            const lx = elem.x + (elem.x2 - elem.x) * ratio;
            const ly = elem.y + (elem.y2 - elem.y) * ratio;
            this.appendSvgLabel(
              group,
              lx,
              ly,
              elem,
              elem.style.labelPosition ?? 'above',
              this.ptToCanvasPx(elem.style.labelOffsetPt ?? 1)
            );
          }
        } else {
          // CircuiTikZ two-terminal wire components
          const dx = elem.x2 - elem.x;
          const dy = elem.y2 - elem.y;
          const len = Math.hypot(dx, dy) || 1;
          const angle = Math.atan2(dy, dx) * (180 / Math.PI);
          const midX = elem.x + dx / 2;
          const midY = elem.y + dy / 2;

          const margin = Math.min(25, len / 2);
          const startX = elem.x + (dx / len) * (len / 2 - margin);
          const startY = elem.y + (dy / len) * (len / 2 - margin);
          const endX = elem.x2 - (dx / len) * (len / 2 - margin);
          const endY = elem.y2 - (dy / len) * (len / 2 - margin);

          for (const [ax, ay, bx, by] of [
            [elem.x, elem.y, startX, startY],
            [endX, endY, elem.x2, elem.y2]
          ]) {
            const seg = activeDocument.createElementNS(SVG_NS, 'line');
            seg.setAttribute('x1', ax.toString());
            seg.setAttribute('y1', ay.toString());
            seg.setAttribute('x2', bx.toString());
            seg.setAttribute('y2', by.toString());
            seg.setAttribute('stroke', strokeColor);
            seg.setAttribute('stroke-width', thickness.toString());
            group.appendChild(seg);
          }

          const innerG = activeDocument.createElementNS(SVG_NS, 'g');
          innerG.setAttribute(
            'transform',
            `translate(${midX}, ${midY}) rotate(${angle}) translate(-25, -10)`
          );
          const svgWrap = activeDocument.createElementNS(SVG_NS, 'g');
          svgWrap.setAttribute('class', 'comp-svg-fill');
          svgWrap.style.color = strokeColor;

          const parser = new DOMParser();
          const doc = parser.parseFromString(elem.svgMarkup, 'text/html');
          const svgNode = doc.querySelector('svg');
          if (svgNode) {
            setCssProps(svgNode, { color: strokeColor });
            svgNode.setAttribute('stroke', strokeColor);
            svgNode.setAttribute('stroke-width', thickness.toString());
            svgWrap.appendChild(activeDocument.importNode(svgNode, true));
          }
          innerG.appendChild(svgWrap);
          group.appendChild(innerG);

          if (elem.label) {
            this.appendSvgLabel(group, midX, midY, elem, elem.style.labelPosition ?? 'above', 14);
          }
        }
      }

      if (isSelected) {
        const handleStart = this.makeHandleCircle(elem.x, elem.y, 'texcore-tikz-handle');
        handleStart.addEventListener('mousedown', e =>
          this.handleWireHandleMouseDown(e, elem, 'start')
        );
        group.appendChild(handleStart);

        const handleEnd = this.makeHandleCircle(elem.x2, elem.y2, 'texcore-tikz-handle');
        handleEnd.addEventListener('mousedown', e =>
          this.handleWireHandleMouseDown(e, elem, 'end')
        );
        group.appendChild(handleEnd);
      }

      this.wiresOverlayEl.appendChild(group);
    });

    // Active wire preview
    if (this.wireStart && this.wireCurrent) {
      this.renderWirePreview();
    }

    // Active polyline draft preview
    if (this.polylineDraft.length > 0) {
      const ptsStr = this.polylineDraft.map(p => `${p.x},${p.y}`).join(' ');
      const draftPoly = activeDocument.createElementNS(SVG_NS, 'polyline');
      draftPoly.setAttribute('points', ptsStr);
      draftPoly.setAttribute('fill', 'none');
      draftPoly.setAttribute('stroke', 'var(--text-accent)');
      draftPoly.setAttribute('stroke-width', '2');
      draftPoly.setAttribute('stroke-dasharray', '5,3');
      this.wiresOverlayEl.appendChild(draftPoly);

      if (this.polylineCursor) {
        const last = this.polylineDraft[this.polylineDraft.length - 1];
        const rubber = activeDocument.createElementNS(SVG_NS, 'line');
        rubber.setAttribute('x1', last.x.toString());
        rubber.setAttribute('y1', last.y.toString());
        rubber.setAttribute('x2', this.polylineCursor.x.toString());
        rubber.setAttribute('y2', this.polylineCursor.y.toString());
        rubber.setAttribute('stroke', 'var(--text-accent)');
        rubber.setAttribute('stroke-width', '1.5');
        rubber.setAttribute('stroke-dasharray', '4,4');
        this.wiresOverlayEl.appendChild(rubber);
      }

      this.polylineDraft.forEach((p, i) => {
        const c = activeDocument.createElementNS(SVG_NS, 'circle');
        c.setAttribute('cx', p.x.toString());
        c.setAttribute('cy', p.y.toString());
        c.setAttribute('r', i === 0 ? '6' : '4');
        c.setAttribute('fill', i === 0 ? 'var(--interactive-accent)' : 'var(--background-primary)');
        c.setAttribute('stroke', 'var(--interactive-accent)');
        c.setAttribute('stroke-width', '2');
        this.wiresOverlayEl.appendChild(c);
      });
    }

    // Active shape drag preview (Rect / Circle tool)
    if (this.shapeDragStart && this.shapeDragCurrent) {
      const activeTool = this.context.getActiveTool();
      if (activeTool === 'rect') {
        const rect = activeDocument.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', Math.min(this.shapeDragStart.x, this.shapeDragCurrent.x).toString());
        rect.setAttribute('y', Math.min(this.shapeDragStart.y, this.shapeDragCurrent.y).toString());
        rect.setAttribute(
          'width',
          Math.abs(this.shapeDragCurrent.x - this.shapeDragStart.x).toString()
        );
        rect.setAttribute(
          'height',
          Math.abs(this.shapeDragCurrent.y - this.shapeDragStart.y).toString()
        );
        rect.setAttribute('fill', 'var(--interactive-accent)');
        rect.setAttribute('fill-opacity', '0.12');
        rect.setAttribute('stroke', 'var(--interactive-accent)');
        rect.setAttribute('stroke-width', '1.6');
        rect.setAttribute('stroke-dasharray', '4,4');
        this.wiresOverlayEl.appendChild(rect);
      } else if (activeTool === 'circle') {
        const r = Math.hypot(
          this.shapeDragCurrent.x - this.shapeDragStart.x,
          this.shapeDragCurrent.y - this.shapeDragStart.y
        );
        const circ = activeDocument.createElementNS(SVG_NS, 'circle');
        circ.setAttribute('cx', this.shapeDragStart.x.toString());
        circ.setAttribute('cy', this.shapeDragStart.y.toString());
        circ.setAttribute('r', r.toString());
        circ.setAttribute('fill', 'var(--interactive-accent)');
        circ.setAttribute('fill-opacity', '0.12');
        circ.setAttribute('stroke', 'var(--interactive-accent)');
        circ.setAttribute('stroke-width', '1.6');
        circ.setAttribute('stroke-dasharray', '4,4');
        this.wiresOverlayEl.appendChild(circ);
      }
    }

    // Magnetic snap ring indicator
    if (this.snapIndicator) {
      const ring = activeDocument.createElementNS(SVG_NS, 'circle');
      ring.setAttribute('cx', this.snapIndicator.x.toString());
      ring.setAttribute('cy', this.snapIndicator.y.toString());
      ring.setAttribute('r', '8');
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', 'var(--interactive-accent)');
      ring.setAttribute('stroke-width', '1.8');
      ring.setAttribute('class', 'texcore-tikz-snap-ring');
      this.wiresOverlayEl.appendChild(ring);
    }

    // Lasso rectangle
    if (this.lassoStart && this.lassoCurrent) {
      const rect = activeDocument.createElementNS(SVG_NS, 'rect');
      const left = Math.min(this.lassoStart.x, this.lassoCurrent.x);
      const right = Math.max(this.lassoStart.x, this.lassoCurrent.x);
      const top = Math.min(this.lassoStart.y, this.lassoCurrent.y);
      const bottom = Math.max(this.lassoStart.y, this.lassoCurrent.y);
      const isEraseMode = this.context.getActiveTool() === 'erase';
      const lassoColor = isEraseMode ? 'var(--text-error)' : 'var(--interactive-accent)';

      rect.setAttribute('x', left.toString());
      rect.setAttribute('y', top.toString());
      rect.setAttribute('width', (right - left).toString());
      rect.setAttribute('height', (bottom - top).toString());
      rect.setAttribute('fill', lassoColor);
      rect.setAttribute('fill-opacity', '0.18');
      rect.setAttribute('stroke', lassoColor);
      rect.setAttribute('stroke-width', '1');
      rect.setAttribute('stroke-dasharray', '4,4');
      this.wiresOverlayEl.appendChild(rect);
    }
  }

  private renderPolyline(elem: EditorElement, selectedVertices: SelectedVertex[]): void {
    const pts = elem.points ?? [];
    if (pts.length < 2) return;
    const isSelected = selectedVertices.some(v => v.elementId === elem.id);
    const strokeColor = elem.style.strokeNone
      ? 'none'
      : isSelected
        ? 'var(--text-accent)'
        : elem.style.color || 'var(--text-normal)';
    const fillColor = resolveCanvasFill(elem);
    const d =
      pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') +
      (elem.closed ? ' Z' : '');

    const group = activeDocument.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', `wire-group${isSelected ? ' selected' : ''}`);
    group.addEventListener('mousedown', e => this.handleElementMouseDown(e, elem));
    group.addEventListener('dblclick', e => {
      e.stopPropagation();
      this.promptInlineLabelEdit(elem);
    });

    const hit = activeDocument.createElementNS(SVG_NS, 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('stroke', 'transparent');
    hit.setAttribute('stroke-width', '12');
    hit.setAttribute('fill', fillColor !== 'none' ? fillColor : 'none');
    hit.setAttribute('fill-opacity', '0');
    hit.classList.add('texcore-tikz-pointer');
    group.appendChild(hit);

    const path = activeDocument.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', fillColor);
    if (elem.style.fillOpacity !== undefined) {
      path.setAttribute('fill-opacity', elem.style.fillOpacity.toString());
    }
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-linecap', 'round');
    this.applyStrokeStyleToSvg(
      path,
      strokeColor,
      elem.style.thickness ?? 1.0,
      elem.style.lineStyle
    );
    group.appendChild(path);

    if (!elem.closed && pts.length >= 2) {
      const p0 = pts[0];
      const p1 = pts[1];
      const pn1 = pts[pts.length - 2];
      const pn = pts[pts.length - 1];
      this.renderLineEnds(
        group,
        p0.x,
        p0.y,
        pn.x,
        pn.y,
        elem,
        strokeColor === 'none' ? 'var(--text-normal)' : strokeColor,
        Math.atan2(p1.y - p0.y, p1.x - p0.x),
        Math.atan2(pn.y - pn1.y, pn.x - pn1.x)
      );
    }

    if (elem.label) {
      const b = getElementBounds(elem, this.context.PX_PER_UNIT);
      this.appendSvgLabel(group, b.cx, b.cy, elem, elem.style.labelPosition ?? 'above', 6);
    }

    if (isSelected) {
      pts.forEach((p, idx) => {
        const h = this.makeHandleCircle(p.x, p.y, 'texcore-tikz-handle', 5);
        h.addEventListener('mousedown', e => this.handlePolylineVertexMouseDown(e, elem, idx));
        group.appendChild(h);
      });
    }

    this.wiresOverlayEl.appendChild(group);
  }

  private renderWirePreview(): void {
    if (!this.wireStart || !this.wireCurrent) return;
    const activeTemplate = this.context.getActiveTemplate();
    const activeTool = this.context.getActiveTool();

    if (
      activeTool === 'curve' ||
      activeTemplate?.name === 'Curved wire' ||
      activeTemplate?.name === 'Curved arrow'
    ) {
      const geom = getCurvedWireGeometry(
        this.wireStart.x,
        this.wireStart.y,
        this.wireCurrent.x,
        this.wireCurrent.y,
        30
      );
      const p = activeDocument.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', geom.pathD);
      p.setAttribute('stroke', 'var(--text-accent)');
      p.setAttribute('stroke-width', '2');
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke-dasharray', '4,4');
      this.wiresOverlayEl.appendChild(p);
      return;
    }

    if (
      activeTemplate &&
      (activeTemplate.name === 'Right bracket' || activeTemplate.name === 'Left bracket')
    ) {
      const dir = activeTemplate.name === 'Left bracket' ? 'left' : 'right';
      const geom = this.getBracketGeometry(
        this.wireStart.x,
        this.wireStart.y,
        this.wireCurrent.x,
        this.wireCurrent.y,
        dir,
        16
      );
      const path = activeDocument.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', geom.pathD);
      path.setAttribute('stroke', 'var(--text-accent)');
      path.setAttribute('stroke-width', '2');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke-dasharray', '4,4');
      this.wiresOverlayEl.appendChild(path);
      return;
    }

    if (
      activeTemplate?.name === 'Spring (Coil)' ||
      activeTemplate?.name === 'Spring (Zigzag)' ||
      activeTemplate?.name === 'Wave'
    ) {
      const d =
        activeTemplate.name === 'Spring (Coil)'
          ? buildCoilPathD(
              this.wireStart.x,
              this.wireStart.y,
              this.wireCurrent.x,
              this.wireCurrent.y
            )
          : activeTemplate.name === 'Spring (Zigzag)'
            ? buildZigzagPathD(
                this.wireStart.x,
                this.wireStart.y,
                this.wireCurrent.x,
                this.wireCurrent.y
              )
            : buildSnakePathD(
                this.wireStart.x,
                this.wireStart.y,
                this.wireCurrent.x,
                this.wireCurrent.y
              );
      const p = activeDocument.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('stroke', 'var(--text-accent)');
      p.setAttribute('stroke-width', '1.8');
      p.setAttribute('fill', 'none');
      this.wiresOverlayEl.appendChild(p);
      return;
    }

    const line = activeDocument.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', this.wireStart.x.toString());
    line.setAttribute('y1', this.wireStart.y.toString());
    line.setAttribute('x2', this.wireCurrent.x.toString());
    line.setAttribute('y2', this.wireCurrent.y.toString());
    line.setAttribute('stroke', 'var(--text-accent)');
    line.setAttribute('stroke-width', '2');
    const dash = getStrokeDashArray(this.context.getActiveWireStyle()) ?? '4,4';
    line.setAttribute('stroke-dasharray', dash);
    this.wiresOverlayEl.appendChild(line);
  }

  private makeHandleCircle(cx: number, cy: number, cls: string, r = 6): SVGCircleElement {
    const h = activeDocument.createElementNS(SVG_NS, 'circle');
    h.setAttribute('cx', cx.toString());
    h.setAttribute('cy', cy.toString());
    h.setAttribute('r', r.toString());
    h.setAttribute('fill', 'var(--interactive-accent)');
    h.setAttribute('stroke', 'var(--text-on-accent)');
    h.setAttribute('stroke-width', '1.5');
    h.classList.add(cls);
    return h;
  }

  private renderPlacedElements(): void {
    this.workspaceEl.querySelectorAll('.placed-element').forEach(el => el.remove());
    const selectedVertices = this.context.getSelectedVertices();
    const elements = this.context.getElements();

    elements.forEach(elem => {
      if (elem.type !== 'component' && elem.type !== 'text') return;

      const isSelected = selectedVertices.some(v => v.elementId === elem.id);
      const el = activeDocument.createElement('div');
      el.className = `placed-element${isSelected ? ' selected' : ''}${elem.type === 'text' ? ' is-text' : ''}`;
      el.style.left = `${elem.x}px`;
      el.style.top = `${elem.y}px`;
      if (elem.rotation) {
        el.style.transform = `rotate(${elem.rotation}deg)`;
      }

      el.addEventListener('mousedown', e => this.handleElementMouseDown(e, elem));

      if (elem.type === 'text') {
        this.renderTextElement(el, elem);
      } else {
        this.renderComponentElement(el, elem, isSelected);
      }
      this.workspaceEl.appendChild(el);
    });
  }

  private renderTextElement(el: HTMLDivElement, elem: EditorElement): void {
    const isEditing = this.editingElementId === elem.id;
    if (isEditing) {
      const input = activeDocument.createElement('input');
      input.type = 'text';
      input.className = 'canvas-inline-text-input';
      input.value = elem.label;
      const fontSizePx = this.ptToCanvasPx(elem.style.fontSize);
      input.style.fontSize = `${fontSizePx}px`;
      if (elem.style.color) input.style.color = elem.style.color;

      input.addEventListener('mousedown', e => e.stopPropagation());
      input.addEventListener('pointerdown', e => e.stopPropagation());
      input.addEventListener('click', e => e.stopPropagation());
      input.addEventListener('dblclick', e => e.stopPropagation());

      let committed = false;
      const commit = () => {
        if (committed) return;
        committed = true;
        this.editingElementId = null;
        const newLabel = input.value.trim();
        if (!newLabel && !elem.label) {
          this.context.handleDeleteElement(elem.id);
        } else {
          elem.label = newLabel;
          elem.style.math = newLabel.includes('$') || /\\[a-zA-Z]+|[_^]/.test(newLabel);
          this.context.handleUpdateElement(elem);
          this.render();
        }
      };

      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.editingElementId = null;
          if (!elem.label) this.context.handleDeleteElement(elem.id);
          else this.render();
        }
      });
      input.addEventListener('blur', () => commit());
      el.appendChild(input);
      window.setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
      return;
    }

    const content = activeDocument.createElement('div');
    content.className = `text-element-content${elem.style.nodeBoxed ? ' is-boxed' : ''}`;
    const fontSizePx = this.ptToCanvasPx(elem.style.fontSize);
    const props: Record<string, string> = {
      'font-size': `${fontSizePx}px`,
      'font-weight': elem.style.bold ? 'bold' : 'normal',
      'font-style': elem.style.italic ? 'italic' : 'normal',
      color: elem.style.color || 'var(--text-normal)'
    };
    const fill = resolveCanvasFill(elem);
    if (fill !== 'none') props['background-color'] = fill;
    if (elem.style.cornerRadiusPt) props['border-radius'] = `${elem.style.cornerRadiusPt}px`;

    // Apply anchor/labelPosition transform so \node[above] sits above its coordinate
    const pos = elem.style.labelPosition;
    const offPx = this.ptToCanvasPx(elem.style.labelOffsetPt ?? 2);
    if (pos === 'above') {
      props.transform = `translate(-50%, calc(-100% - ${offPx}px))`;
    } else if (pos === 'below') {
      props.transform = `translate(-50%, ${offPx}px)`;
    } else if (pos === 'left') {
      props.transform = `translate(calc(-100% - ${offPx}px), -50%)`;
    } else if (pos === 'right') {
      props.transform = `translate(${offPx}px, -50%)`;
    } else if (pos === 'above left') {
      props.transform = `translate(calc(-100% - ${offPx}px), calc(-100% - ${offPx}px))`;
    } else if (pos === 'above right') {
      props.transform = `translate(${offPx}px, calc(-100% - ${offPx}px))`;
    } else if (pos === 'below left') {
      props.transform = `translate(calc(-100% - ${offPx}px), ${offPx}px)`;
    } else if (pos === 'below right') {
      props.transform = `translate(${offPx}px, ${offPx}px)`;
    }

    setCssProps(content, props);
    el.addEventListener('dblclick', e => {
      e.stopPropagation();
      this.startEditing(elem.id);
    });
    void this.textRenderer.renderTextOrMath(
      content,
      elem.label || 'Text',
      elem.style.fontSize,
      elem.style.color
    );
    el.appendChild(content);
  }

  private renderComponentElement(
    el: HTMLDivElement,
    elem: EditorElement,
    isSelected: boolean
  ): void {
    const visual = activeDocument.createElement('div');
    visual.className = 'node-visual';
    const strokeColor = elem.style.strokeNone ? 'none' : elem.style.color || 'var(--text-normal)';
    const fillColor = resolveCanvasFill(elem);
    const strokePx = Math.max(1, this.ptToCanvasPx(elem.style.thickness ?? 1.0));
    visual.style.color = elem.style.color || 'var(--text-normal)';

    const isPureCircle =
      elem.name === 'Circle' ||
      elem.name === 'Filled Circle' ||
      elem.name === 'Open node' ||
      elem.name === 'Filled node';

    let radiusPx = 0;

    if (isPureCircle) {
      const isFilledShape =
        elem.name === 'Filled Circle' ||
        elem.name === 'Filled node' ||
        Boolean(elem.style.fillColor && elem.style.rawFillColor !== 'none');
      const defaultRadius = elem.name.toLowerCase().includes('circle') ? 12.0 : 2.0;
      radiusPx = this.ptToCanvasPx(elem.radius ?? defaultRadius);
      const pad = strokePx / 2 + 4;
      const size = Math.ceil((radiusPx + pad) * 2);
      const center = size / 2;

      const svgEl = activeDocument.createElementNS(SVG_NS, 'svg');
      svgEl.setAttribute('width', size.toString());
      svgEl.setAttribute('height', size.toString());
      svgEl.setAttribute('viewBox', `0 0 ${size} ${size}`);
      svgEl.classList.add('texcore-tikz-overflow-visible');

      const circleEl = activeDocument.createElementNS(SVG_NS, 'circle');
      circleEl.setAttribute('cx', center.toString());
      circleEl.setAttribute('cy', center.toString());
      circleEl.setAttribute('r', radiusPx.toString());

      const effectiveFill =
        elem.name === 'Filled Circle' || elem.name === 'Filled node'
          ? fillColor !== 'none'
            ? fillColor
            : elem.style.color || 'var(--text-normal)'
          : fillColor;

      circleEl.setAttribute('fill', isFilledShape ? effectiveFill : 'none');
      if (elem.style.fillOpacity !== undefined) {
        circleEl.setAttribute('fill-opacity', elem.style.fillOpacity.toString());
      }
      if (
        elem.style.strokeNone ||
        (elem.name === 'Filled node' && !elem.style.color && elem.style.fillColor)
      ) {
        circleEl.setAttribute('stroke', 'none');
      } else if (elem.name === 'Filled Circle' || elem.name === 'Filled node') {
        circleEl.setAttribute('stroke', elem.style.rawFillColor === 'white' ? strokeColor : 'none');
        if (elem.style.rawFillColor === 'white') {
          circleEl.setAttribute('stroke-width', strokePx.toString());
        }
      } else {
        this.applyStrokeStyleToSvg(circleEl, strokeColor, strokePx, elem.style.lineStyle);
      }
      svgEl.appendChild(circleEl);
      visual.appendChild(svgEl);

      if (isSelected && (elem.name === 'Circle' || elem.name === 'Filled Circle')) {
        const handle = activeDocument.createElement('div');
        handle.className = 'texcore-tikz-resize-handle';
        setCssProps(handle, { left: `${radiusPx}px`, top: '0px' });
        handle.addEventListener('mousedown', e => this.handleRadiusHandleMouseDown(e, elem));
        el.appendChild(handle);
      }
    } else if (RESIZABLE_SHAPE_NAMES.has(elem.name)) {
      const wPx =
        (elem.width ?? (elem.name === 'Ellipse' ? 1.2 : elem.name === 'Grid' ? 3 : 0.8)) *
        this.context.PX_PER_UNIT;
      const hPx =
        (elem.height ??
          (elem.name === 'Ellipse'
            ? 0.7
            : elem.name === 'Mass block'
              ? 0.6
              : elem.name === 'Grid'
                ? 2
                : 0.8)) * this.context.PX_PER_UNIT;
      const pad = strokePx + 4;
      const svgW = wPx + pad * 2;
      const svgH = hPx + pad * 2;

      const svgEl = activeDocument.createElementNS(SVG_NS, 'svg');
      svgEl.setAttribute('width', svgW.toString());
      svgEl.setAttribute('height', svgH.toString());
      svgEl.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
      svgEl.classList.add('texcore-tikz-overflow-visible');

      if (elem.name === 'Ellipse') {
        const ell = activeDocument.createElementNS(SVG_NS, 'ellipse');
        ell.setAttribute('cx', (svgW / 2).toString());
        ell.setAttribute('cy', (svgH / 2).toString());
        ell.setAttribute('rx', (wPx / 2).toString());
        ell.setAttribute('ry', (hPx / 2).toString());
        ell.setAttribute('fill', fillColor);
        if (elem.style.fillOpacity !== undefined) {
          ell.setAttribute('fill-opacity', elem.style.fillOpacity.toString());
        }
        this.applyStrokeStyleToSvg(ell, strokeColor, strokePx, elem.style.lineStyle);
        svgEl.appendChild(ell);
      } else if (elem.name === 'Diamond') {
        const poly = activeDocument.createElementNS(SVG_NS, 'polygon');
        poly.setAttribute(
          'points',
          `${svgW / 2},${pad} ${svgW - pad},${svgH / 2} ${svgW / 2},${svgH - pad} ${pad},${svgH / 2}`
        );
        poly.setAttribute('fill', fillColor);
        this.applyStrokeStyleToSvg(poly, strokeColor, strokePx, elem.style.lineStyle);
        svgEl.appendChild(poly);
      } else if (elem.name === 'Grid') {
        const stepPx = Math.max(8, (elem.style.gridStep ?? 0.5) * this.context.PX_PER_UNIT);
        const gridColor = elem.style.color || 'var(--text-muted)';
        let d = '';
        for (let gx = 0; gx <= wPx + 0.5; gx += stepPx) {
          d += `M ${pad + gx} ${pad} L ${pad + gx} ${pad + hPx} `;
        }
        for (let gy = 0; gy <= hPx + 0.5; gy += stepPx) {
          d += `M ${pad} ${pad + gy} L ${pad + wPx} ${pad + gy} `;
        }
        const gp = activeDocument.createElementNS(SVG_NS, 'path');
        gp.setAttribute('d', d);
        gp.setAttribute('stroke', gridColor);
        gp.setAttribute('stroke-width', Math.max(0.75, strokePx * 0.6).toString());
        gp.setAttribute('fill', 'none');
        svgEl.appendChild(gp);
      } else {
        const rect = activeDocument.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', pad.toString());
        rect.setAttribute('y', pad.toString());
        rect.setAttribute('width', wPx.toString());
        rect.setAttribute('height', hPx.toString());
        const rx = elem.style.cornerRadiusPt ?? (elem.name === 'Rounded box' ? 6 : 0);
        if (rx > 0) {
          rect.setAttribute('rx', rx.toString());
          rect.setAttribute('ry', rx.toString());
        }
        rect.setAttribute(
          'fill',
          elem.name === 'Mass block' && fillColor === 'none'
            ? 'var(--background-primary)'
            : fillColor
        );
        if (elem.style.fillOpacity !== undefined) {
          rect.setAttribute('fill-opacity', elem.style.fillOpacity.toString());
        }
        this.applyStrokeStyleToSvg(rect, strokeColor, strokePx, elem.style.lineStyle);
        svgEl.appendChild(rect);
      }
      visual.appendChild(svgEl);

      if (isSelected) {
        const handle = activeDocument.createElement('div');
        handle.className = 'texcore-tikz-resize-handle';
        setCssProps(handle, { left: `${wPx / 2}px`, top: `${hPx / 2}px` });
        handle.addEventListener('mousedown', e => this.handleShapeResizeMouseDown(e, elem));
        el.appendChild(handle);
      }
    } else if (elem.name === 'Arc' || elem.name === 'Angle') {
      const rPx = this.ptToCanvasPx(elem.radius ?? 17);
      const size = Math.ceil((rPx + 20) * 2);
      const c = size / 2;
      const svgEl = activeDocument.createElementNS(SVG_NS, 'svg');
      svgEl.setAttribute('width', size.toString());
      svgEl.setAttribute('height', size.toString());
      svgEl.setAttribute('viewBox', `0 0 ${size} ${size}`);
      svgEl.classList.add('texcore-tikz-overflow-visible');

      const arc = getArcPathD(
        c,
        c,
        rPx,
        elem.startAngle ?? 0,
        elem.endAngle ?? (elem.name === 'Angle' ? 45 : 90)
      );
      const path = activeDocument.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', arc.pathD);
      path.setAttribute('fill', 'none');
      this.applyStrokeStyleToSvg(path, strokeColor, strokePx, elem.style.lineStyle);
      svgEl.appendChild(path);

      if (elem.style.arrowEnd && elem.style.arrowEnd !== 'none') {
        const endRad = -((elem.endAngle ?? 90) * Math.PI) / 180;
        const tangent =
          (elem.endAngle ?? 90) >= (elem.startAngle ?? 0)
            ? endRad - Math.PI / 2
            : endRad + Math.PI / 2;
        appendArrowHead(svgEl, arc.ex, arc.ey, tangent, strokeColor, 8);
      }
      visual.appendChild(svgEl);
      radiusPx = rPx;
    } else {
      // Standard SVG icon components (gates, flowcharts, automata, pulley, pivot, etc.)
      const parser = new DOMParser();
      const doc = parser.parseFromString(elem.svgMarkup, 'text/html');
      const svgNode = doc.querySelector('svg');
      if (svgNode) {
        const imported = activeDocument.importNode(svgNode, true) as SVGElement;
        const elemColor = elem.style.color || 'var(--text-normal)';
        setCssProps(imported, { color: elemColor });
        if (elem.style.thickness !== undefined) {
          const strokeW = Math.max(0.5, elem.style.thickness * 1.5).toString();
          imported.querySelectorAll('[stroke-width]').forEach(child => {
            if (child.getAttribute('stroke') !== 'none') {
              child.setAttribute('stroke-width', strokeW);
            }
          });
        }
        visual.appendChild(imported);
      }
    }

    el.addEventListener('dblclick', e => {
      e.stopPropagation();
      this.promptInlineLabelEdit(elem);
    });
    el.appendChild(visual);

    if (elem.label) {
      const label = activeDocument.createElement('div');
      label.className = 'node-label';
      const fontSizePx = this.ptToCanvasPx(elem.style.fontSize);
      const centeredInside =
        elem.name === 'Rectangle' ||
        elem.name === 'Rounded box' ||
        elem.name === 'Mass block' ||
        elem.name === 'Ellipse' ||
        elem.name === 'Diamond';
      const props: Record<string, string> = {
        'font-size': `${fontSizePx}px`,
        'font-weight': elem.style.bold ? 'bold' : 'normal',
        'font-style': elem.style.italic ? 'italic' : 'normal',
        color: elem.style.color || 'var(--text-normal)'
      };
      if (centeredInside && (!elem.style.labelPosition || elem.style.labelPosition === 'center')) {
        props.top = '0px';
        props.transform = 'translate(-50%, -50%)';
      } else {
        const off = getDirectionalLabelOffset(
          elem.style.labelPosition ?? 'below',
          this.ptToCanvasPx(elem.style.labelOffsetPt ?? 2),
          radiusPx
        );
        props.left = `${off.dx}px`;
        props.top = `${off.dy}px`;
        props.transform =
          off.align === 'left'
            ? 'translate(-100%, -50%)'
            : off.align === 'right'
              ? 'translate(0, -50%)'
              : 'translate(-50%, -50%)';
      }
      setCssProps(label, props);
      void this.textRenderer.renderTextOrMath(
        label,
        elem.label,
        elem.style.fontSize,
        elem.style.color
      );
      el.appendChild(label);
    }
  }

  private getCanvasCoords(
    e: MouseEvent,
    snap = true,
    excludeIds?: Set<string>
  ): { x: number; y: number; snappedToVertex?: boolean } {
    const rect = this.workspaceEl.getBoundingClientRect();
    const zoom = this.context.getZoom();
    const rawX = (e.clientX - rect.left) / zoom;
    const rawY = (e.clientY - rect.top) / zoom;

    if (snap && !e.ctrlKey) {
      const mag = findMagneticSnapPoint(rawX, rawY, this.context.getElements(), excludeIds, 10);
      if (mag) {
        return { x: mag.x, y: mag.y, snappedToVertex: true };
      }
    }

    if (snap && this.context.isSnapToGrid() && !e.ctrlKey) {
      const gridSize = this.context.getSnapStepPx();
      return {
        x: Math.round((rawX - this.context.ORIGIN_X) / gridSize) * gridSize + this.context.ORIGIN_X,
        y: Math.round((rawY - this.context.ORIGIN_Y) / gridSize) * gridSize + this.context.ORIGIN_Y
      };
    }
    return { x: Math.round(rawX), y: Math.round(rawY) };
  }

  private handleHoverMove(e: MouseEvent): void {
    const coords = this.getCanvasCoords(e, true);
    this.snapIndicator = coords.snappedToVertex ? { x: coords.x, y: coords.y } : null;

    if (this.polylineDraft.length > 0) {
      const last = this.polylineDraft[this.polylineDraft.length - 1];
      const next = e.shiftKey
        ? constrainAngle(last.x, last.y, coords.x, coords.y, 15)
        : { x: coords.x, y: coords.y };
      this.polylineCursor = next;
      const dist = (
        Math.hypot(next.x - last.x, next.y - last.y) / this.context.PX_PER_UNIT
      ).toFixed(2);
      this.updateHud(
        this.formatCoordsHud(next.x, next.y, `L ${dist} · ${this.polylineDraft.length} pts`)
      );
      this.renderWires();
      return;
    }

    if (!this.wireStart && !this.shapeDragStart) {
      this.updateHud(this.formatCoordsHud(coords.x, coords.y));
      if (this.snapIndicator || this.wiresOverlayEl.querySelector('.texcore-tikz-snap-ring')) {
        this.renderWires();
      }
    }
  }

  private handleCanvasDblClick(e: MouseEvent): void {
    if (this.context.getActiveTool() === 'polyline' && this.polylineDraft.length >= 2) {
      e.preventDefault();
      e.stopPropagation();
      this.commitActivePolyline(false);
    }
  }

  private handleCanvasMouseDown(e: MouseEvent): void {
    const activeTool = this.context.getActiveTool();
    const activeTemplate = this.context.getActiveTemplate();

    if (e.button !== 0) return;

    const coords = this.getCanvasCoords(e);

    if (activeTool === 'polyline') {
      e.preventDefault();
      if (this.polylineDraft.length >= 3) {
        const first = this.polylineDraft[0];
        if (Math.hypot(coords.x - first.x, coords.y - first.y) <= 12) {
          this.commitActivePolyline(true);
          return;
        }
      }
      const next =
        e.shiftKey && this.polylineDraft.length > 0
          ? constrainAngle(
              this.polylineDraft[this.polylineDraft.length - 1].x,
              this.polylineDraft[this.polylineDraft.length - 1].y,
              coords.x,
              coords.y,
              15
            )
          : { x: coords.x, y: coords.y };
      this.polylineDraft.push(next);
      this.polylineCursor = next;
      this.renderWires();
      return;
    }

    if (activeTool === 'rect' || activeTool === 'circle') {
      e.preventDefault();
      this.shapeDragStart = { x: coords.x, y: coords.y };
      this.shapeDragCurrent = { x: coords.x, y: coords.y };

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!this.shapeDragStart) return;
        const mCoords = this.getCanvasCoords(moveEvent);
        if (activeTool === 'rect' && moveEvent.shiftKey) {
          const dx = mCoords.x - this.shapeDragStart.x;
          const dy = mCoords.y - this.shapeDragStart.y;
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          this.shapeDragCurrent = {
            x: this.shapeDragStart.x + Math.sign(dx || 1) * side,
            y: this.shapeDragStart.y + Math.sign(dy || 1) * side
          };
        } else {
          this.shapeDragCurrent = { x: mCoords.x, y: mCoords.y };
        }
        const wU = (
          Math.abs(this.shapeDragCurrent.x - this.shapeDragStart.x) / this.context.PX_PER_UNIT
        ).toFixed(2);
        const hU = (
          Math.abs(this.shapeDragCurrent.y - this.shapeDragStart.y) / this.context.PX_PER_UNIT
        ).toFixed(2);
        this.updateHud(
          this.formatCoordsHud(
            this.shapeDragCurrent.x,
            this.shapeDragCurrent.y,
            activeTool === 'rect'
              ? `${wU} × ${hU}`
              : `r ${Math.hypot(parseFloat(wU), parseFloat(hU)).toFixed(2)}`
          )
        );
        this.renderWires();
      };

      const onMouseUp = () => {
        if (this.shapeDragStart && this.shapeDragCurrent) {
          const dx = this.shapeDragCurrent.x - this.shapeDragStart.x;
          const dy = this.shapeDragCurrent.y - this.shapeDragStart.y;
          if (activeTool === 'rect') {
            const w = Math.max(0.4, Math.abs(dx) / this.context.PX_PER_UNIT);
            const h = Math.max(0.4, Math.abs(dy) / this.context.PX_PER_UNIT);
            const cx =
              Math.hypot(dx, dy) > 8
                ? (this.shapeDragStart.x + this.shapeDragCurrent.x) / 2
                : this.shapeDragStart.x;
            const cy =
              Math.hypot(dx, dy) > 8
                ? (this.shapeDragStart.y + this.shapeDragCurrent.y) / 2
                : this.shapeDragStart.y;
            const tpl = AssetsManager.getCoreComponents().find(t => t.name === 'Rectangle');
            if (tpl) {
              this.context.handleAddElement({
                type: 'component',
                name: 'Rectangle',
                x: cx,
                y: cy,
                width: Number(w.toFixed(2)),
                height: Number(h.toFixed(2)),
                label: '',
                rotation: 0,
                style: { ...this.context.DEFAULT_STYLE },
                svgMarkup: tpl.svgMarkup,
                tikzCommand: tpl.tikzCommand
              });
            }
          } else {
            const rPx = Math.hypot(dx, dy);
            const rPt =
              rPx > 8 ? Number(((rPx / this.context.PX_PER_UNIT) * PT_PER_CM).toFixed(1)) : 12.0;
            const tpl = AssetsManager.getCoreComponents().find(t => t.name === 'Circle');
            if (tpl) {
              this.context.handleAddElement({
                type: 'component',
                name: 'Circle',
                x: this.shapeDragStart.x,
                y: this.shapeDragStart.y,
                radius: rPt,
                label: '',
                rotation: 0,
                style: { ...this.context.DEFAULT_STYLE },
                svgMarkup: tpl.svgMarkup,
                tikzCommand: tpl.tikzCommand
              });
            }
          }
        }
        this.shapeDragStart = null;
        this.shapeDragCurrent = null;
        this.renderWires();
        activeDocument.removeEventListener('mousemove', onMouseMove);
        activeDocument.removeEventListener('mouseup', onMouseUp);
      };

      activeDocument.addEventListener('mousemove', onMouseMove);
      activeDocument.addEventListener('mouseup', onMouseUp);
      return;
    }

    if (activeTemplate && activeTemplate.type === 'component') {
      let radius: number | undefined;
      let width: number | undefined;
      let height: number | undefined;
      let startAngle: number | undefined;
      let endAngle: number | undefined;
      let label = '';

      if (activeTemplate.name.toLowerCase().includes('junction')) radius = 2.5;
      else if (activeTemplate.name.toLowerCase().includes('circle')) radius = 12.0;
      else if (activeTemplate.name === 'Arc') {
        radius = 17.0;
        startAngle = 0;
        endAngle = 90;
      } else if (activeTemplate.name === 'Angle') {
        radius = 17.0;
        startAngle = 0;
        endAngle = 45;
        label = '$\\theta$';
      } else if (activeTemplate.name.toLowerCase().includes('node')) radius = 2.0;
      else if (activeTemplate.name === 'Ellipse') {
        width = 1.2;
        height = 0.7;
      } else if (activeTemplate.name === 'Grid') {
        width = 3.0;
        height = 2.0;
      } else if (activeTemplate.name === 'Mass block') {
        width = 0.8;
        height = 0.6;
        label = '$m$';
      } else if (RESIZABLE_SHAPE_NAMES.has(activeTemplate.name)) {
        width = 1.0;
        height = 0.8;
      }

      this.context.handleAddElement({
        type: 'component',
        name: activeTemplate.name,
        x: coords.x,
        y: coords.y,
        width,
        height,
        radius,
        startAngle,
        endAngle,
        label,
        rotation: 0,
        style: {
          ...this.context.DEFAULT_STYLE,
          math: label.includes('$'),
          gridStep: activeTemplate.name === 'Grid' ? 0.5 : undefined,
          cornerRadiusPt: activeTemplate.name === 'Rounded box' ? 6 : undefined,
          rawFillColor: activeTemplate.name === 'Mass block' ? 'white' : undefined,
          fillColor: activeTemplate.name === 'Mass block' ? '#ffffff' : undefined
        },
        svgMarkup: activeTemplate.svgMarkup,
        tikzCommand: activeTemplate.tikzCommand
      });
      e.preventDefault();
    } else if (
      activeTool === 'wire' ||
      activeTool === 'curve' ||
      (activeTemplate && activeTemplate.type === 'wire')
    ) {
      this.wireStart = { x: coords.x, y: coords.y };
      this.wireCurrent = { x: coords.x, y: coords.y };
      e.preventDefault();

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!this.wireStart) return;
        const mCoords = this.getCanvasCoords(moveEvent);
        const end = moveEvent.shiftKey
          ? constrainAngle(this.wireStart.x, this.wireStart.y, mCoords.x, mCoords.y, 15)
          : { x: mCoords.x, y: mCoords.y };
        this.wireCurrent = end;
        const lenU = (
          Math.hypot(end.x - this.wireStart.x, end.y - this.wireStart.y) / this.context.PX_PER_UNIT
        ).toFixed(2);
        const deg = Math.round(
          (-Math.atan2(end.y - this.wireStart.y, end.x - this.wireStart.x) * 180) / Math.PI
        );
        this.updateHud(this.formatCoordsHud(end.x, end.y, `L ${lenU} · ${deg}°`));
        this.renderWires();
      };

      const onMouseUp = () => {
        if (this.wireStart && this.wireCurrent) {
          const dist = Math.hypot(
            this.wireCurrent.x - this.wireStart.x,
            this.wireCurrent.y - this.wireStart.y
          );
          const isBracket =
            activeTemplate &&
            (activeTemplate.name === 'Right bracket' || activeTemplate.name === 'Left bracket');

          if (dist > 10 || isBracket) {
            const startX = this.wireStart.x;
            let startY = this.wireStart.y;
            const endX = this.wireCurrent.x;
            let endY = this.wireCurrent.y;

            if (dist <= 10 && isBracket) {
              const halfH = this.context.PX_PER_UNIT;
              startY = this.wireStart.y - halfH;
              endY = this.wireStart.y + halfH;
            }

            const angleVal = Math.round(Math.atan2(endY - startY, endX - startX) * (180 / Math.PI));
            const normalizedAngle = (angleVal + 360) % 360;

            if (isBracket && activeTemplate) {
              const dir = activeTemplate.name === 'Left bracket' ? 'left' : 'right';
              this.context.handleAddElement({
                type: 'wire',
                name: activeTemplate.name,
                x: startX,
                y: startY,
                x2: endX,
                y2: endY,
                label: '',
                rotation: 0,
                style: {
                  ...this.context.DEFAULT_STYLE,
                  thickness: 1.5,
                  bracketDirection: dir,
                  bracketAmplitude: 16
                },
                svgMarkup: activeTemplate.svgMarkup,
                tikzCommand: activeTemplate.tikzCommand
              });
            } else if (activeTool === 'curve') {
              const tpl = AssetsManager.getCoreComponents().find(t => t.name === 'Curved wire');
              this.context.handleAddElement({
                type: 'wire',
                name: 'Curved wire',
                x: startX,
                y: startY,
                x2: endX,
                y2: endY,
                label: '',
                rotation: normalizedAngle,
                style: {
                  ...this.context.DEFAULT_STYLE,
                  lineStyle: this.context.getActiveWireStyle(),
                  bendAngle: 30
                },
                svgMarkup: tpl?.svgMarkup ?? '',
                tikzCommand: tpl?.tikzCommand ?? ''
              });
            } else if (activeTemplate && activeTemplate.type === 'wire') {
              const isWireComp = activeTemplate.name === 'Wire';
              const wireStyle = isWireComp ? this.context.getActiveWireStyle() : undefined;
              const isArrow =
                activeTemplate.name === 'Arrow' || activeTemplate.name === 'Curved arrow';
              const isDouble = activeTemplate.name === 'Double arrow';
              const isDim = activeTemplate.name === 'Dimension';
              this.context.handleAddElement({
                type: 'wire',
                name: activeTemplate.name,
                x: startX,
                y: startY,
                x2: endX,
                y2: endY,
                label: '',
                rotation: normalizedAngle,
                style: {
                  ...this.context.DEFAULT_STYLE,
                  lineStyle: wireStyle,
                  arrowStyle: isArrow || isDouble || isDim,
                  arrowEnd: isDim ? 'measure' : isDouble ? 'both' : isArrow ? 'end' : undefined,
                  bendAngle:
                    activeTemplate.name === 'Curved wire' || activeTemplate.name === 'Curved arrow'
                      ? 30
                      : undefined
                },
                svgMarkup:
                  isWireComp && wireStyle
                    ? AssetsManager.getWireSvgMarkup(wireStyle)
                    : activeTemplate.svgMarkup,
                tikzCommand:
                  isWireComp && wireStyle
                    ? AssetsManager.getWireTikzCommand(wireStyle)
                    : activeTemplate.tikzCommand
              });
            } else {
              const wireStyle = this.context.getActiveWireStyle();
              this.context.handleAddElement({
                type: 'wire',
                name: 'Wire',
                x: startX,
                y: startY,
                x2: endX,
                y2: endY,
                label: '',
                rotation: normalizedAngle,
                style: {
                  ...this.context.DEFAULT_STYLE,
                  lineStyle: wireStyle
                },
                svgMarkup: AssetsManager.getWireSvgMarkup(wireStyle),
                tikzCommand: AssetsManager.getWireTikzCommand(wireStyle)
              });
            }
          }
        }
        this.wireStart = null;
        this.wireCurrent = null;
        this.renderWires();
        activeDocument.removeEventListener('mousemove', onMouseMove);
        activeDocument.removeEventListener('mouseup', onMouseUp);
      };

      activeDocument.addEventListener('mousemove', onMouseMove);
      activeDocument.addEventListener('mouseup', onMouseUp);
    } else if (activeTool === 'text') {
      const template = activeTemplate ?? {
        name: 'Text',
        type: 'text',
        category: 'Basic',
        svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><text x="50%" y="60%" dominant-baseline="middle" text-anchor="middle" font-size="22" font-family="serif" font-weight="bold" fill="currentColor">Aa</text></svg>`,
        tikzCommand: '\\node[font={fontSize}] at ({x}, {y}) {{label}};'
      };
      const created = this.context.handleAddElement({
        type: 'text',
        name: 'Text',
        x: coords.x,
        y: coords.y,
        label: '',
        rotation: 0,
        style: { ...this.context.DEFAULT_STYLE },
        svgMarkup: template.svgMarkup,
        tikzCommand: template.tikzCommand
      });
      if (created) this.startEditing(created.id);
    } else if (activeTool === 'select' || activeTool === 'erase') {
      const isMultiSelect = e.shiftKey || e.ctrlKey || e.metaKey;
      if (activeTool === 'select' && !isMultiSelect) {
        this.context.handleSelectVertices([]);
      }

      const nonSnappedCoords = this.getCanvasCoords(e, false);
      this.lassoStart = { x: nonSnappedCoords.x, y: nonSnappedCoords.y };
      this.lassoCurrent = { x: nonSnappedCoords.x, y: nonSnappedCoords.y };

      const onMouseMove = (moveEvent: MouseEvent) => {
        const mCoords = this.getCanvasCoords(moveEvent, false);
        this.lassoCurrent = { x: mCoords.x, y: mCoords.y };
        this.renderWires();
      };

      const onMouseUp = () => {
        if (this.lassoStart && this.lassoCurrent) {
          if (activeTool === 'erase') this.applyLassoErase();
          else this.applyLassoSelection(isMultiSelect);
        }
        this.lassoStart = null;
        this.lassoCurrent = null;
        this.renderWires();
        activeDocument.removeEventListener('mousemove', onMouseMove);
        activeDocument.removeEventListener('mouseup', onMouseUp);
      };

      activeDocument.addEventListener('mousemove', onMouseMove);
      activeDocument.addEventListener('mouseup', onMouseUp);
    }
  }

  private applyLassoErase(): void {
    if (!this.lassoStart || !this.lassoCurrent) return;
    const left = Math.min(this.lassoStart.x, this.lassoCurrent.x);
    const right = Math.max(this.lassoStart.x, this.lassoCurrent.x);
    const top = Math.min(this.lassoStart.y, this.lassoCurrent.y);
    const bottom = Math.max(this.lassoStart.y, this.lassoCurrent.y);

    const toDeleteIds: string[] = [];
    this.context.getElements().forEach(elem => {
      if (elem.type === 'wire' && elem.x2 !== undefined && elem.y2 !== undefined) {
        if (segmentIntersectsRect(elem.x, elem.y, elem.x2, elem.y2, left, top, right, bottom)) {
          toDeleteIds.push(elem.id);
        }
      } else if (elem.type === 'polyline' && elem.points && elem.points.length >= 2) {
        for (let i = 0; i < elem.points.length - 1; i++) {
          if (
            segmentIntersectsRect(
              elem.points[i].x,
              elem.points[i].y,
              elem.points[i + 1].x,
              elem.points[i + 1].y,
              left,
              top,
              right,
              bottom
            )
          ) {
            toDeleteIds.push(elem.id);
            break;
          }
        }
      } else {
        const b = getElementBounds(elem, this.context.PX_PER_UNIT);
        if (b.maxX >= left && b.minX <= right && b.maxY >= top && b.minY <= bottom) {
          toDeleteIds.push(elem.id);
        }
      }
    });

    if (toDeleteIds.length > 0) this.context.handleDeleteElements(toDeleteIds);
  }

  private applyLassoSelection(isMultiSelect = false): void {
    if (!this.lassoStart || !this.lassoCurrent) return;
    const left = Math.min(this.lassoStart.x, this.lassoCurrent.x);
    const right = Math.max(this.lassoStart.x, this.lassoCurrent.x);
    const top = Math.min(this.lassoStart.y, this.lassoCurrent.y);
    const bottom = Math.max(this.lassoStart.y, this.lassoCurrent.y);

    const isInside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
    const lassoVertices: SelectedVertex[] = [];

    this.context.getElements().forEach(elem => {
      if (elem.type === 'wire' && elem.x2 !== undefined && elem.y2 !== undefined) {
        if (isInside(elem.x, elem.y)) lassoVertices.push({ elementId: elem.id, vertex: 'start' });
        if (isInside(elem.x2, elem.y2)) lassoVertices.push({ elementId: elem.id, vertex: 'end' });
      } else if (elem.type === 'polyline' && elem.points) {
        if (elem.points.some(p => isInside(p.x, p.y))) {
          elem.points.forEach((_, idx) => lassoVertices.push({ elementId: elem.id, vertex: idx }));
        }
      } else {
        if (isInside(elem.x, elem.y)) lassoVertices.push({ elementId: elem.id, vertex: 'center' });
      }
    });

    if (isMultiSelect) {
      const merged = [...this.context.getSelectedVertices()];
      lassoVertices.forEach(v => {
        if (!merged.some(e => e.elementId === v.elementId && e.vertex === v.vertex)) {
          merged.push(v);
        }
      });
      this.context.handleSelectVertices(merged);
    } else {
      this.context.handleSelectVertices(lassoVertices);
    }
  }

  private handleElementMouseDown(e: MouseEvent, elem: EditorElement): void {
    const activeTool = this.context.getActiveTool();
    e.stopPropagation();
    if (e.button !== 0) return;

    if (activeTool === 'erase') {
      this.context.handleDeleteElement(elem.id);
      return;
    }

    const isMultiSelect = e.shiftKey || e.ctrlKey || e.metaKey;
    const clickedVertices: SelectedVertex[] =
      elem.type === 'wire'
        ? [
            { elementId: elem.id, vertex: 'start' },
            { elementId: elem.id, vertex: 'end' }
          ]
        : elem.type === 'polyline' && elem.points
          ? elem.points.map((_, idx) => ({ elementId: elem.id, vertex: idx }))
          : [{ elementId: elem.id, vertex: 'center' }];

    const selectedVertices = this.context.getSelectedVertices();
    const isAlreadySelected = selectedVertices.some(v => v.elementId === elem.id);

    if (isMultiSelect) {
      if (isAlreadySelected) {
        this.context.handleSelectVertices(selectedVertices.filter(v => v.elementId !== elem.id));
      } else {
        this.context.handleSelectVertices([...selectedVertices, ...clickedVertices]);
      }
    } else if (!isAlreadySelected) {
      this.context.handleSelectVertices(clickedVertices);
    }

    if (activeTool === 'select') {
      this.dragStartCoords = { x: e.clientX, y: e.clientY };
      this.dragInitialState = JSON.parse(
        JSON.stringify(this.context.getElements())
      ) as EditorElement[];

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!this.dragStartCoords) return;
        const zoom = this.context.getZoom();
        const rawDx = (moveEvent.clientX - this.dragStartCoords.x) / zoom;
        const rawDy = (moveEvent.clientY - this.dragStartCoords.y) / zoom;

        let snappedDx = Math.round(rawDx);
        let snappedDy = Math.round(rawDy);
        if (this.context.isSnapToGrid() && !moveEvent.ctrlKey) {
          const gridSize = this.context.getSnapStepPx();
          snappedDx = Math.round(rawDx / gridSize) * gridSize;
          snappedDy = Math.round(rawDy / gridSize) * gridSize;
        }

        const currentSelVertices = this.context.getSelectedVertices();
        const newElements = this.dragInitialState.map(initialEl => {
          const el: EditorElement = { ...initialEl };
          if (el.type === 'wire' && el.x2 !== undefined && el.y2 !== undefined) {
            if (currentSelVertices.some(v => v.elementId === el.id && v.vertex === 'start')) {
              el.x = initialEl.x + snappedDx;
              el.y = initialEl.y + snappedDy;
            }
            if (currentSelVertices.some(v => v.elementId === el.id && v.vertex === 'end')) {
              el.x2 = (initialEl.x2 ?? 0) + snappedDx;
              el.y2 = (initialEl.y2 ?? 0) + snappedDy;
            }
          } else if (el.type === 'polyline' && initialEl.points) {
            if (currentSelVertices.some(v => v.elementId === el.id)) {
              el.points = initialEl.points.map(p => ({ x: p.x + snappedDx, y: p.y + snappedDy }));
              el.x = initialEl.x + snappedDx;
              el.y = initialEl.y + snappedDy;
            }
          } else if (currentSelVertices.some(v => v.elementId === el.id && v.vertex === 'center')) {
            el.x = initialEl.x + snappedDx;
            el.y = initialEl.y + snappedDy;
          }
          return el;
        });

        this.context.setElements(newElements);
        this.context.renderCanvas();
      };

      const onMouseUp = () => {
        this.context.saveHistoryState();
        this.dragStartCoords = null;
        this.dragInitialState = [];
        activeDocument.removeEventListener('mousemove', onMouseMove);
        activeDocument.removeEventListener('mouseup', onMouseUp);
      };

      activeDocument.addEventListener('mousemove', onMouseMove);
      activeDocument.addEventListener('mouseup', onMouseUp);
    }
  }

  private handleWireHandleMouseDown(
    e: MouseEvent,
    elem: EditorElement,
    handleType: 'start' | 'end'
  ): void {
    e.stopPropagation();
    if (e.button !== 0) return;
    const elemId = elem.id;
    const exclude = new Set([elemId]);

    const onMouseMove = (moveEvent: MouseEvent) => {
      const live = this.context.getElements().find(el => el.id === elemId);
      if (!live) return;
      const coords = this.getCanvasCoords(moveEvent, true, exclude);
      let newX = live.x;
      let newY = live.y;
      let newX2 = live.x2 ?? 0;
      let newY2 = live.y2 ?? 0;

      if (handleType === 'start') {
        const pt = moveEvent.shiftKey
          ? constrainAngle(newX2, newY2, coords.x, coords.y, 15)
          : coords;
        newX = pt.x;
        newY = pt.y;
      } else {
        const pt = moveEvent.shiftKey ? constrainAngle(newX, newY, coords.x, coords.y, 15) : coords;
        newX2 = pt.x;
        newY2 = pt.y;
      }

      const angleVal = Math.round(Math.atan2(newY2 - newY, newX2 - newX) * (180 / Math.PI));
      const lenU = (Math.hypot(newX2 - newX, newY2 - newY) / this.context.PX_PER_UNIT).toFixed(2);
      this.updateHud(
        this.formatCoordsHud(
          handleType === 'start' ? newX : newX2,
          handleType === 'start' ? newY : newY2,
          `L ${lenU} · ${-angleVal}°`
        )
      );

      this.context.handleUpdateElement(
        {
          ...live,
          x: newX,
          y: newY,
          x2: newX2,
          y2: newY2,
          rotation: (angleVal + 360) % 360
        },
        false
      );
    };

    this.registerDragListeners(onMouseMove, () => {
      this.context.saveHistoryState();
    });
  }

  private handlePolylineVertexMouseDown(e: MouseEvent, elem: EditorElement, idx: number): void {
    e.stopPropagation();
    if (e.button !== 0 || !elem.points) return;
    const elemId = elem.id;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const coords = this.getCanvasCoords(moveEvent);
      const live = this.context.getElements().find(el => el.id === elemId);
      if (!live?.points) return;
      const nextPts = live.points.map((p, i) => (i === idx ? { x: coords.x, y: coords.y } : p));
      const avgX = nextPts.reduce((s, p) => s + p.x, 0) / nextPts.length;
      const avgY = nextPts.reduce((s, p) => s + p.y, 0) / nextPts.length;
      this.updateHud(this.formatCoordsHud(coords.x, coords.y, `Vertex ${idx + 1}`));
      this.context.handleUpdateElement({ ...live, x: avgX, y: avgY, points: nextPts }, false);
    };

    this.registerDragListeners(onMouseMove, () => {
      this.context.saveHistoryState();
    });
  }

  private handleBendHandleMouseDown(e: MouseEvent, elem: EditorElement): void {
    e.stopPropagation();
    if (e.button !== 0 || elem.x2 === undefined || elem.y2 === undefined) return;
    const elemId = elem.id;
    const x1 = elem.x;
    const y1 = elem.y;
    const x2 = elem.x2;
    const y2 = elem.y2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const nx = dy / len;
    const ny = -dx / len;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const live = this.context.getElements().find(el => el.id === elemId);
      if (!live) return;
      const coords = this.getCanvasCoords(moveEvent, false);
      const signed = (coords.x - mx) * nx + (coords.y - my) * ny;
      const deg = Math.max(
        -85,
        Math.min(85, Math.round((Math.atan(signed / len) * 2 * 180) / Math.PI))
      );
      this.updateHud(`Bend ${deg}°`);
      this.context.handleUpdateElement(
        { ...live, style: { ...live.style, bendAngle: deg } },
        false
      );
    };

    this.registerDragListeners(onMouseMove, () => {
      this.context.saveHistoryState();
    });
  }

  private handleShapeResizeMouseDown(e: MouseEvent, elem: EditorElement): void {
    e.stopPropagation();
    if (e.button !== 0) return;
    const elemId = elem.id;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const live = this.context.getElements().find(el => el.id === elemId);
      if (!live) return;
      const coords = this.getCanvasCoords(moveEvent);
      let halfW = Math.max(0.15, Math.abs(coords.x - live.x) / this.context.PX_PER_UNIT);
      let halfH = Math.max(0.15, Math.abs(coords.y - live.y) / this.context.PX_PER_UNIT);
      if (moveEvent.shiftKey) {
        const m = Math.max(halfW, halfH);
        halfW = m;
        halfH = m;
      }
      const w = Number((halfW * 2).toFixed(2));
      const h = Number((halfH * 2).toFixed(2));
      this.updateHud(`${w.toFixed(2)} × ${h.toFixed(2)}`);
      this.context.handleUpdateElement({ ...live, width: w, height: h }, false);
    };

    this.registerDragListeners(onMouseMove, () => {
      this.context.saveHistoryState();
    });
  }

  private handleRadiusHandleMouseDown(e: MouseEvent, elem: EditorElement): void {
    e.stopPropagation();
    if (e.button !== 0) return;
    const elemId = elem.id;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const live = this.context.getElements().find(el => el.id === elemId);
      if (!live) return;
      const coords = this.getCanvasCoords(moveEvent);
      const rPx = Math.max(4, Math.hypot(coords.x - live.x, coords.y - live.y));
      const rPt = Number(((rPx / this.context.PX_PER_UNIT) * PT_PER_CM).toFixed(1));
      this.updateHud(`r ${rPt} pt (${(rPt / PT_PER_CM).toFixed(2)})`);
      this.context.handleUpdateElement({ ...live, radius: rPt }, false);
    };

    this.registerDragListeners(onMouseMove, () => {
      this.context.saveHistoryState();
    });
  }
}
