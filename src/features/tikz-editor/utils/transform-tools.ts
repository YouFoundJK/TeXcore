import { type EditorElement } from '../types';
import { PT_PER_CM } from '../constants';

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

export function getElementBounds(elem: EditorElement, pxPerUnit = 80): BoundingBox {
  if (elem.type === 'wire' && elem.x2 !== undefined && elem.y2 !== undefined) {
    const minX = Math.min(elem.x, elem.x2);
    const maxX = Math.max(elem.x, elem.x2);
    const minY = Math.min(elem.y, elem.y2);
    const maxY = Math.max(elem.y, elem.y2);
    return {
      minX,
      minY,
      maxX,
      maxY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      width: maxX - minX,
      height: maxY - minY
    };
  }

  if (elem.type === 'polyline' && elem.points && elem.points.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of elem.points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    return {
      minX,
      minY,
      maxX,
      maxY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      width: maxX - minX,
      height: maxY - minY
    };
  }

  if (elem.width !== undefined && elem.height !== undefined) {
    const halfW = (elem.width * pxPerUnit) / 2;
    const halfH = (elem.height * pxPerUnit) / 2;
    return {
      minX: elem.x - halfW,
      maxX: elem.x + halfW,
      minY: elem.y - halfH,
      maxY: elem.y + halfH,
      cx: elem.x,
      cy: elem.y,
      width: halfW * 2,
      height: halfH * 2
    };
  }

  if (elem.radius !== undefined) {
    const rPx = elem.radius * (pxPerUnit / PT_PER_CM);
    return {
      minX: elem.x - rPx,
      maxX: elem.x + rPx,
      minY: elem.y - rPx,
      maxY: elem.y + rPx,
      cx: elem.x,
      cy: elem.y,
      width: rPx * 2,
      height: rPx * 2
    };
  }

  return {
    minX: elem.x,
    maxX: elem.x,
    minY: elem.y,
    maxY: elem.y,
    cx: elem.x,
    cy: elem.y,
    width: 0,
    height: 0
  };
}

export function translateElement(elem: EditorElement, dx: number, dy: number): EditorElement {
  const next: EditorElement = { ...elem, x: elem.x + dx, y: elem.y + dy };
  if (elem.x2 !== undefined) next.x2 = elem.x2 + dx;
  if (elem.y2 !== undefined) next.y2 = elem.y2 + dy;
  if (elem.points) {
    next.points = elem.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
  }
  return next;
}

export function alignElements(
  elements: EditorElement[],
  selectedIds: Set<string>,
  mode: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom',
  pxPerUnit = 80
): EditorElement[] {
  const selected = elements.filter(el => selectedIds.has(el.id));
  if (selected.length < 2) return elements;

  const bounds = selected.map(el => ({ id: el.id, b: getElementBounds(el, pxPerUnit) }));
  const targetLeft = Math.min(...bounds.map(x => x.b.minX));
  const targetRight = Math.max(...bounds.map(x => x.b.maxX));
  const targetTop = Math.min(...bounds.map(x => x.b.minY));
  const targetBottom = Math.max(...bounds.map(x => x.b.maxY));
  const targetCx = (targetLeft + targetRight) / 2;
  const targetCy = (targetTop + targetBottom) / 2;

  const bMap = new Map(bounds.map(x => [x.id, x.b]));
  return elements.map(el => {
    const b = bMap.get(el.id);
    if (!b) return el;
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = targetLeft - b.minX;
    else if (mode === 'right') dx = targetRight - b.maxX;
    else if (mode === 'centerX') dx = targetCx - b.cx;
    else if (mode === 'top') dy = targetTop - b.minY;
    else if (mode === 'bottom') dy = targetBottom - b.maxY;
    else if (mode === 'centerY') dy = targetCy - b.cy;
    return translateElement(el, dx, dy);
  });
}

export function distributeElements(
  elements: EditorElement[],
  selectedIds: Set<string>,
  axis: 'horizontal' | 'vertical',
  pxPerUnit = 80
): EditorElement[] {
  const selected = elements
    .filter(el => selectedIds.has(el.id))
    .map(el => ({ el, b: getElementBounds(el, pxPerUnit) }));
  if (selected.length < 3) return elements;

  selected.sort((a, b) => (axis === 'horizontal' ? a.b.cx - b.b.cx : a.b.cy - b.b.cy));
  const first = axis === 'horizontal' ? selected[0].b.cx : selected[0].b.cy;
  const last =
    axis === 'horizontal' ? selected[selected.length - 1].b.cx : selected[selected.length - 1].b.cy;
  const step = (last - first) / (selected.length - 1);

  const offsets = new Map<string, { dx: number; dy: number }>();
  selected.forEach((item, i) => {
    const target = first + i * step;
    offsets.set(
      item.el.id,
      axis === 'horizontal' ? { dx: target - item.b.cx, dy: 0 } : { dx: 0, dy: target - item.b.cy }
    );
  });

  return elements.map(el => {
    const off = offsets.get(el.id);
    return off ? translateElement(el, off.dx, off.dy) : el;
  });
}

export function flipElements(
  elements: EditorElement[],
  selectedIds: Set<string>,
  axis: 'horizontal' | 'vertical',
  pxPerUnit = 80
): EditorElement[] {
  const selected = elements.filter(el => selectedIds.has(el.id));
  if (selected.length === 0) return elements;

  const bounds = selected.map(el => getElementBounds(el, pxPerUnit));
  const cx = (Math.min(...bounds.map(b => b.minX)) + Math.max(...bounds.map(b => b.maxX))) / 2;
  const cy = (Math.min(...bounds.map(b => b.minY)) + Math.max(...bounds.map(b => b.maxY))) / 2;

  return elements.map(el => {
    if (!selectedIds.has(el.id)) return el;
    const next: EditorElement = { ...el, style: { ...el.style } };
    if (axis === 'horizontal') {
      next.x = 2 * cx - el.x;
      if (el.x2 !== undefined) next.x2 = 2 * cx - el.x2;
      if (el.points) next.points = el.points.map(p => ({ x: 2 * cx - p.x, y: p.y }));
      if (el.name === 'Curved wire' || el.name === 'Curved arrow') {
        next.style.bendAngle = -(el.style.bendAngle ?? 30);
      }
      if (el.name === 'Right bracket') {
        next.name = 'Left bracket';
        next.style.bracketDirection = 'left';
      } else if (el.name === 'Left bracket') {
        next.name = 'Right bracket';
        next.style.bracketDirection = 'right';
      }
    } else {
      next.y = 2 * cy - el.y;
      if (el.y2 !== undefined) next.y2 = 2 * cy - el.y2;
      if (el.points) next.points = el.points.map(p => ({ x: p.x, y: 2 * cy - p.y }));
      if (el.name === 'Curved wire' || el.name === 'Curved arrow') {
        next.style.bendAngle = -(el.style.bendAngle ?? 30);
      }
      if (el.name === 'Wall / support') {
        next.style.flipHatch = !el.style.flipHatch;
      }
    }
    return next;
  });
}

export function rotateSelection90(
  elements: EditorElement[],
  selectedIds: Set<string>,
  dir: 'cw' | 'ccw',
  pxPerUnit = 80
): EditorElement[] {
  const selected = elements.filter(el => selectedIds.has(el.id));
  if (selected.length === 0) return elements;

  const bounds = selected.map(el => getElementBounds(el, pxPerUnit));
  const cx = (Math.min(...bounds.map(b => b.minX)) + Math.max(...bounds.map(b => b.maxX))) / 2;
  const cy = (Math.min(...bounds.map(b => b.minY)) + Math.max(...bounds.map(b => b.maxY))) / 2;

  const rotPt = (x: number, y: number) => {
    const dx = x - cx;
    const dy = y - cy;
    // In canvas coords (y down), CW 90° is (-dy, dx), CCW 90° is (dy, -dx)
    return dir === 'cw' ? { x: cx - dy, y: cy + dx } : { x: cx + dy, y: cy - dx };
  };

  return elements.map(el => {
    if (!selectedIds.has(el.id)) return el;
    const next: EditorElement = { ...el, style: { ...el.style } };
    const p1 = rotPt(el.x, el.y);
    next.x = Math.round(p1.x);
    next.y = Math.round(p1.y);
    if (el.x2 !== undefined && el.y2 !== undefined) {
      const p2 = rotPt(el.x2, el.y2);
      next.x2 = Math.round(p2.x);
      next.y2 = Math.round(p2.y);
    }
    if (el.points) {
      next.points = el.points.map(p => {
        const rp = rotPt(p.x, p.y);
        return { x: Math.round(rp.x), y: Math.round(rp.y) };
      });
    }
    if (el.width !== undefined && el.height !== undefined) {
      next.width = el.height;
      next.height = el.width;
    }
    const deltaAngle = dir === 'cw' ? 90 : -90;
    next.rotation = (((el.rotation + deltaAngle) % 360) + 360) % 360;
    if (el.startAngle !== undefined && el.endAngle !== undefined) {
      // TikZ angles are CCW, so CW is -90
      const tikzDelta = dir === 'cw' ? -90 : 90;
      next.startAngle = el.startAngle + tikzDelta;
      next.endAngle = el.endAngle + tikzDelta;
    }
    return next;
  });
}

export function reorderElements(
  elements: EditorElement[],
  selectedIds: Set<string>,
  action: 'front' | 'back' | 'forward' | 'backward'
): EditorElement[] {
  if (selectedIds.size === 0) return elements;
  const list = [...elements];
  if (action === 'front') {
    const rest = list.filter(e => !selectedIds.has(e.id));
    const sel = list.filter(e => selectedIds.has(e.id));
    return [...rest, ...sel];
  }
  if (action === 'back') {
    const rest = list.filter(e => !selectedIds.has(e.id));
    const sel = list.filter(e => selectedIds.has(e.id));
    return [...sel, ...rest];
  }
  if (action === 'forward') {
    for (let i = list.length - 2; i >= 0; i--) {
      if (selectedIds.has(list[i].id) && !selectedIds.has(list[i + 1].id)) {
        const tmp = list[i];
        list[i] = list[i + 1];
        list[i + 1] = tmp;
      }
    }
    return list;
  }
  // backward
  for (let i = 1; i < list.length; i++) {
    if (selectedIds.has(list[i].id) && !selectedIds.has(list[i - 1].id)) {
      const tmp = list[i];
      list[i] = list[i - 1];
      list[i - 1] = tmp;
    }
  }
  return list;
}

export function repeatElementsArray(
  elementsToRepeat: EditorElement[],
  count: number,
  dxUnits: number,
  dyUnits: number,
  pxPerUnit: number,
  createId: () => string
): EditorElement[] {
  const copies: EditorElement[] = [];
  const stepX = dxUnits * pxPerUnit;
  const stepY = -dyUnits * pxPerUnit; // canvas y is inverted
  for (let i = 1; i <= count; i++) {
    for (const el of elementsToRepeat) {
      const clone = JSON.parse(JSON.stringify(el)) as EditorElement;
      clone.id = createId();
      copies.push(translateElement(clone, stepX * i, stepY * i));
    }
  }
  return copies;
}

export function constrainAngle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stepDeg = 15
): { x: number; y: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return { x: x2, y: y2 };
  const angleRad = Math.atan2(dy, dx);
  const stepRad = (stepDeg * Math.PI) / 180;
  const snapped = Math.round(angleRad / stepRad) * stepRad;
  return {
    x: Math.round(x1 + len * Math.cos(snapped)),
    y: Math.round(y1 + len * Math.sin(snapped))
  };
}

export function findMagneticSnapPoint(
  x: number,
  y: number,
  elements: EditorElement[],
  excludeIds?: Set<string>,
  thresholdPx = 10
): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let bestDist = thresholdPx;

  const check = (px: number, py: number) => {
    const d = Math.hypot(px - x, py - y);
    if (d <= bestDist) {
      bestDist = d;
      best = { x: px, y: py };
    }
  };

  for (const el of elements) {
    if (excludeIds?.has(el.id)) continue;
    check(el.x, el.y);
    if (el.x2 !== undefined && el.y2 !== undefined) {
      check(el.x2, el.y2);
    }
    if (el.points) {
      for (const p of el.points) check(p.x, p.y);
    }
  }
  return best;
}

export function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  left: number,
  top: number,
  right: number,
  bottom: number
): boolean {
  const inside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
  if (inside(x1, y1) || inside(x2, y2)) return true;

  const ccw = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
  const segHit = (ax: number, ay: number, bx: number, by: number) =>
    ccw(x1, y1, ax, ay, bx, by) !== ccw(x2, y2, ax, ay, bx, by) &&
    ccw(x1, y1, x2, y2, ax, ay) !== ccw(x1, y1, x2, y2, bx, by);

  return (
    segHit(left, top, right, top) ||
    segHit(right, top, right, bottom) ||
    segHit(right, bottom, left, bottom) ||
    segHit(left, bottom, left, top)
  );
}
