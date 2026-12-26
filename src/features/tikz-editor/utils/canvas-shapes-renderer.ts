import { type EditorElement, type LabelPosition } from '../types';
import { SVG_NS, resolveArrowEndStyle } from '../constants';

export { resolveArrowEndStyle as getArrowEndStyle };

/**
 * Resolves a theme-safe fill color for canvas rendering.
 * White-filled TikZ shapes (`fill=white`) render using `var(--background-primary)`
 * so they cleanly mask lines behind them in both dark and light Obsidian themes.
 */
export function resolveCanvasFill(elem: EditorElement): string {
  const raw = elem.style.rawFillColor?.toLowerCase();
  if (raw === 'none') return 'none';
  if (raw === 'white' || elem.style.fillColor?.toLowerCase() === '#ffffff') {
    return 'var(--background-primary)';
  }
  return elem.style.fillColor ?? 'none';
}

export function getStrokeDashArray(lineStyle?: string): string | null {
  if (lineStyle === 'dashed') return '6,4';
  if (lineStyle === 'dotted') return '2,4';
  if (lineStyle === 'dashdotted') return '8,4,2,4';
  return null;
}

export function appendArrowHead(
  group: SVGElement,
  tipX: number,
  tipY: number,
  angleRad: number,
  color: string,
  headLen = 10,
  withBar = false
): void {
  const p1x = tipX - headLen * Math.cos(angleRad - Math.PI / 6);
  const p1y = tipY - headLen * Math.sin(angleRad - Math.PI / 6);
  const p2x = tipX - headLen * Math.cos(angleRad + Math.PI / 6);
  const p2y = tipY - headLen * Math.sin(angleRad + Math.PI / 6);
  const head = activeDocument.createElementNS(SVG_NS, 'polygon');
  head.setAttribute('points', `${tipX},${tipY} ${p1x},${p1y} ${p2x},${p2y}`);
  head.setAttribute('fill', color);
  group.appendChild(head);

  if (withBar) {
    appendEndBar(group, tipX, tipY, angleRad, color, 8);
  }
}

export function appendEndBar(
  group: SVGElement,
  x: number,
  y: number,
  angleRad: number,
  color: string,
  halfLen = 8
): void {
  const nx = -Math.sin(angleRad);
  const ny = Math.cos(angleRad);
  const bar = activeDocument.createElementNS(SVG_NS, 'line');
  bar.setAttribute('x1', (x - nx * halfLen).toString());
  bar.setAttribute('y1', (y - ny * halfLen).toString());
  bar.setAttribute('x2', (x + nx * halfLen).toString());
  bar.setAttribute('y2', (y + ny * halfLen).toString());
  bar.setAttribute('stroke', color);
  bar.setAttribute('stroke-width', '1.6');
  group.appendChild(bar);
}

export function buildZigzagPathD(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  amp = 8,
  segLen = 12,
  leadPx = 12
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 4) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const pre = Math.min(leadPx, len * 0.2);
  const usable = len - 2 * pre;
  const n = Math.max(2, Math.round(usable / segLen));
  const step = usable / n;
  const parts: string[] = [`M ${x1} ${y1}`, `L ${x1 + ux * pre} ${y1 + uy * pre}`];
  for (let i = 0; i < n; i++) {
    const d = pre + (i + 0.5) * step;
    const sign = i % 2 === 0 ? 1 : -1;
    parts.push(`L ${x1 + ux * d + nx * sign * amp} ${y1 + uy * d + ny * sign * amp}`);
  }
  parts.push(`L ${x2 - ux * pre} ${y2 - uy * pre}`, `L ${x2} ${y2}`);
  return parts.join(' ');
}

export function buildCoilPathD(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  amp = 9,
  segLen = 13,
  leadPx = 12
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 4) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const pre = Math.min(leadPx, len * 0.18);
  const usable = Math.max(10, len - 2 * pre);
  const loops = Math.max(3, Math.round(usable / segLen));
  const samples = loops * 16;
  const parts: string[] = [`M ${x1} ${y1}`, `L ${x1 + ux * pre} ${y1 + uy * pre}`];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const theta = t * loops * Math.PI * 2;
    const s = pre + t * usable + Math.sin(theta) * (segLen * 0.28);
    const n = (1 - Math.cos(theta)) * 0.5 * amp * 2 - amp;
    parts.push(`L ${(x1 + ux * s + nx * n).toFixed(2)} ${(y1 + uy * s + ny * n).toFixed(2)}`);
  }
  parts.push(`L ${x2} ${y2}`);
  return parts.join(' ');
}

export function buildSnakePathD(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  amp = 7,
  wavelength = 24
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 4) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const cycles = Math.max(1, Math.round(len / wavelength));
  const samples = cycles * 14;
  const parts: string[] = [`M ${x1} ${y1}`];
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const s = t * len;
    const n = Math.sin(t * cycles * Math.PI * 2) * amp;
    parts.push(`L ${(x1 + ux * s + nx * n).toFixed(2)} ${(y1 + uy * s + ny * n).toFixed(2)}`);
  }
  return parts.join(' ');
}

export function buildWallHatchLinesD(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  flip = false,
  step = 16
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 4) return '';
  const ux = dx / len;
  const uy = dy / len;
  const sign = flip ? -1 : 1;
  // In canvas coords (y down), normal pointing "up" for horizontal left->right line is (0, -1)
  const nx = uy * sign;
  const ny = -ux * sign;
  const parts: string[] = [];
  for (let d = 6; d < len - 4; d += step) {
    const sx = x1 + ux * d;
    const sy = y1 + uy * d;
    const ex = sx + ux * 9 + nx * 13;
    const ey = sy + uy * 9 + ny * 13;
    parts.push(`M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`);
  }
  return parts.join(' ');
}

export function buildDamperPaths(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { pistonD: string; cylinderD: string } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 8) return { pistonD: `M ${x1} ${y1} L ${x2} ${y2}`, cylinderD: '' };
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const mid = len / 2;
  const p = (s: number, t: number) =>
    `${(x1 + ux * s + nx * t).toFixed(1)} ${(y1 + uy * s + ny * t).toFixed(1)}`;
  const pistonD = `M ${p(0, 0)} L ${p(mid - 9, 0)} M ${p(mid - 9, -11)} L ${p(mid - 9, 11)}`;
  const cylinderD = `M ${p(mid + 9, -13)} L ${p(mid - 16, -13)} L ${p(mid - 16, 13)} L ${p(mid + 9, 13)} M ${p(mid + 9, 0)} L ${p(len, 0)}`;
  return { pistonD, cylinderD };
}

export function getCurvedWireGeometry(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bendDeg = 30
): {
  pathD: string;
  cpX: number;
  cpY: number;
  midX: number;
  midY: number;
  startAngle: number;
  endAngle: number;
} {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  if (len < 1) {
    return {
      pathD: `M ${x1} ${y1} L ${x2} ${y2}`,
      cpX: mx,
      cpY: my,
      midX: mx,
      midY: my,
      startAngle: 0,
      endAngle: 0
    };
  }
  // In canvas coords (y down), TikZ bend left curves toward (dy, -dx)
  const nx = dy / len;
  const ny = -dx / len;
  const rad = (bendDeg * Math.PI) / 180;
  const offset = len * Math.tan(rad / 2);
  const cpX = mx + nx * offset * 2;
  const cpY = my + ny * offset * 2;
  const midX = 0.25 * x1 + 0.5 * cpX + 0.25 * x2;
  const midY = 0.25 * y1 + 0.5 * cpY + 0.25 * y2;
  const startAngle = Math.atan2(cpY - y1, cpX - x1);
  const endAngle = Math.atan2(y2 - cpY, x2 - cpX);
  return {
    pathD: `M ${x1} ${y1} Q ${cpX} ${cpY} ${x2} ${y2}`,
    cpX,
    cpY,
    midX,
    midY,
    startAngle,
    endAngle
  };
}

export function getDirectionalLabelOffset(
  pos: LabelPosition | undefined,
  offsetPx: number,
  radiusPx = 0
): { dx: number; dy: number; align: 'left' | 'right' | 'center' } {
  const base = radiusPx + offsetPx;
  switch (pos) {
    case 'above':
      return { dx: 0, dy: -(base + 12), align: 'center' };
    case 'below':
      return { dx: 0, dy: base + 12, align: 'center' };
    case 'left':
      return { dx: -(base + 6), dy: 0, align: 'left' };
    case 'right':
      return { dx: base + 6, dy: 0, align: 'right' };
    case 'above left':
      return { dx: -(base + 4), dy: -(base + 10), align: 'left' };
    case 'above right':
      return { dx: base + 4, dy: -(base + 10), align: 'right' };
    case 'below left':
      return { dx: -(base + 4), dy: base + 10, align: 'left' };
    case 'below right':
      return { dx: base + 4, dy: base + 10, align: 'right' };
    case 'center':
    default:
      return { dx: 0, dy: radiusPx > 0 ? radiusPx + 12 : 0, align: 'center' };
  }
}

export function getArcPathD(
  cx: number,
  cy: number,
  rPx: number,
  startDeg: number,
  endDeg: number
): { pathD: string; sx: number; sy: number; ex: number; ey: number; midX: number; midY: number } {
  const toRad = Math.PI / 180;
  // TikZ angles are counter-clockwise from +x (y up), SVG has y down
  const sx = cx + rPx * Math.cos(startDeg * toRad);
  const sy = cy - rPx * Math.sin(startDeg * toRad);
  const ex = cx + rPx * Math.cos(endDeg * toRad);
  const ey = cy - rPx * Math.sin(endDeg * toRad);
  const delta = endDeg - startDeg;
  const largeArc = Math.abs(delta) > 180 ? 1 : 0;
  const sweep = delta >= 0 ? 0 : 1; // CCW in math coords = sweep 0 in SVG y-down
  const midDeg = (startDeg + endDeg) / 2;
  const midX = cx + (rPx + 16) * Math.cos(midDeg * toRad);
  const midY = cy - (rPx + 16) * Math.sin(midDeg * toRad);
  return {
    pathD: `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${rPx.toFixed(2)} ${rPx.toFixed(2)} 0 ${largeArc} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`,
    sx,
    sy,
    ex,
    ey,
    midX,
    midY
  };
}
