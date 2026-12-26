import {
  type ArrowEndStyle,
  type EditorElement,
  type LabelPosition,
  type LineStyleType
} from './types';

export const PT_PER_CM = 28.452756;
export const SVG_NS = 'http://www.w3.org/2000/svg';

export const RESIZABLE_SHAPE_NAMES = new Set<string>([
  'Rectangle',
  'Rounded box',
  'Mass block',
  'Ellipse',
  'Diamond',
  'Grid'
]);

export const SPECIAL_WIRE_NAMES = new Set<string>([
  'Wire',
  'Dashed Wire',
  'Arrow',
  'Double arrow',
  'Dimension',
  'Curved wire',
  'Curved arrow',
  'Orthogonal wire',
  'Spring (Coil)',
  'Spring (Zigzag)',
  'Wave',
  'Damper',
  'Wall / support',
  'Coordinate axes'
]);

export const WIRE_STYLE_OPTIONS: { value: LineStyleType; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'dashdotted', label: 'Dash-dotted' },
  { value: 'double', label: 'Double' },
  { value: 'crossed', label: 'Crossed' }
];

export const ARROW_STYLE_OPTIONS: { value: ArrowEndStyle; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'end', label: 'End (->)' },
  { value: 'start', label: 'Start (<-)' },
  { value: 'both', label: 'Both (<->)' },
  { value: 'measure', label: 'Dimension (|<->|)' },
  { value: 'bar-end', label: 'Bar (|->)' }
];

export const LABEL_POSITION_OPTIONS: { value: LabelPosition; label: string }[] = [
  { value: 'center', label: 'Center' },
  { value: 'above', label: 'Above' },
  { value: 'below', label: 'Below' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'above left', label: 'Above left' },
  { value: 'above right', label: 'Above right' },
  { value: 'below left', label: 'Below left' },
  { value: 'below right', label: 'Below right' }
];

export function resolveArrowEndStyle(elem: EditorElement): ArrowEndStyle {
  if (elem.style.arrowEnd) return elem.style.arrowEnd;
  if (elem.name === 'Dimension') return 'measure';
  if (elem.name === 'Double arrow') return 'both';
  if (elem.name === 'Arrow' || elem.name === 'Curved arrow' || elem.style.arrowStyle) {
    return 'end';
  }
  return 'none';
}
