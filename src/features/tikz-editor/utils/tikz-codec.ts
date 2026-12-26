import {
  type ArrowEndStyle,
  type ArrowHeadType,
  type EditorElement,
  type EditorElementStyle,
  type LabelPosition,
  type LineStyleType
} from '../types';
import { AssetsManager } from '../assets-manager';
import { stripLatexComments } from 'utils/parse';
import { normalizeHexColor, parseColorToRgbTuple } from 'utils/color';
import {
  evalTikzMath,
  expandForeachLoops,
  parseTikzPoint,
  resolveTikzPoint,
  unitFactor
} from './tikz-math-eval';
import { PT_PER_CM } from '../constants';

export interface TikzParseResult {
  elements: EditorElement[];
  pictureOptions: string;
  preambleLines?: string[];
  passthroughStatements?: string[];
}

const KNOWN_CIRCUIT_TOKENS = new Set([
  'R',
  'C',
  'vC',
  'pC',
  'L',
  'battery2',
  'vsource',
  'vsourcesin',
  'isource',
  'D',
  'zD',
  'leD',
  'nos',
  'lamp',
  'rmeter'
]);

export class TikzCodec {
  constructor(
    private toCanvasX: (x: number) => number,
    private toCanvasY: (y: number) => number,
    private fromCanvasX: (x: number) => number,
    private fromCanvasY: (y: number) => number,
    private createId: () => string,
    private defaultStyle: EditorElementStyle
  ) {}

  private parseNumber(value: string): number {
    return Number.parseFloat(value.trim());
  }

  private colorNameToHex(name: string): string | null {
    const map: Record<string, string> = {
      black: '#000000',
      white: '#ffffff',
      red: '#ef4444',
      green: '#22c55e',
      blue: '#3b82f6',
      cyan: '#06b6d4',
      magenta: '#ec4899',
      yellow: '#eab308',
      gray: '#6b7280',
      grey: '#6b7280',
      darkgray: '#374151',
      lightgray: '#d1d5db',
      orange: '#f97316',
      purple: '#a855f7',
      violet: '#8b5cf6',
      teal: '#14b8a6',
      olive: '#84cc16',
      lime: '#84cc16',
      brown: '#a16207',
      pink: '#ec4899'
    };
    return map[name.toLowerCase()] ?? null;
  }

  private parseHex(hex: string): { r: number; g: number; b: number } | null {
    if (hex.startsWith('#')) hex = hex.slice(1);
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map(c => c + c)
        .join('');
    }
    if (hex.length === 6) {
      const num = parseInt(hex, 16);
      if (!isNaN(num)) {
        return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
      }
    }
    return null;
  }

  private parseTikzColor(colorStr: string): { hex: string; raw?: string } | null {
    const trimmed = colorStr.trim();
    if (!trimmed) return null;

    const rgb255Match = trimmed.match(/\{?rgb,255:red,(\d+);green,(\d+);blue,(\d+)\}?/i);
    if (rgb255Match) {
      const r = parseInt(rgb255Match[1], 10);
      const g = parseInt(rgb255Match[2], 10);
      const b = parseInt(rgb255Match[3], 10);
      const hex = `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`;
      return { hex };
    }

    const htmlMatch = trimmed.match(/\{?HTML\}?\{?([0-9a-fA-F]{6})\}?/i);
    if (htmlMatch) {
      return { hex: `#${htmlMatch[1].toLowerCase()}` };
    }

    const normalizedHex = normalizeHexColor(trimmed);
    if (normalizedHex) {
      return { hex: normalizedHex };
    }

    const parts = trimmed.split('!');
    if (parts.length === 1) {
      const hex = this.colorNameToHex(parts[0]);
      return hex ? { hex, raw: trimmed } : null;
    }

    const c1Hex = this.colorNameToHex(parts[0]);
    if (!c1Hex) return null;
    const pct = parseFloat(parts[1]);
    if (isNaN(pct)) return null;
    const weight = pct / 100;
    const c2Hex = parts[2] ? this.colorNameToHex(parts[2]) || '#ffffff' : '#ffffff';

    const rgb1 = this.parseHex(c1Hex) || { r: 0, g: 0, b: 0 };
    const rgb2 = this.parseHex(c2Hex) || { r: 255, g: 255, b: 255 };

    const r = Math.round(rgb1.r * weight + rgb2.r * (1 - weight));
    const g = Math.round(rgb1.g * weight + rgb2.g * (1 - weight));
    const b = Math.round(rgb1.b * weight + rgb2.b * (1 - weight));

    const hex = `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`;
    return { hex, raw: trimmed };
  }

  private parseLengthToPt(rawVal: string, unit?: string): number | undefined {
    const val = parseFloat(rawVal);
    if (!Number.isFinite(val)) return undefined;
    return val * unitFactor(unit, 'pt');
  }

  private parseNodePlacement(optsStr: string): {
    labelPosition?: LabelPosition;
    labelOffsetPt?: number;
    labelPosRatio?: number;
  } {
    const res: {
      labelPosition?: LabelPosition;
      labelOffsetPt?: number;
      labelPosRatio?: number;
    } = {};

    if (!optsStr) return res;

    // Path ratio
    const posMatch = optsStr.match(/\bpos\s*=\s*(-?\d+(?:\.\d+)?)/i);
    if (posMatch) {
      const p = parseFloat(posMatch[1]);
      if (Number.isFinite(p)) res.labelPosRatio = Math.max(0, Math.min(1, p));
    } else if (/\bmidway\b/i.test(optsStr)) {
      res.labelPosRatio = 0.5;
    } else if (/\bvery near start\b/i.test(optsStr)) {
      res.labelPosRatio = 0.125;
    } else if (/\bnear start\b/i.test(optsStr)) {
      res.labelPosRatio = 0.25;
    } else if (/\bvery near end\b/i.test(optsStr)) {
      res.labelPosRatio = 0.875;
    } else if (/\bnear end\b/i.test(optsStr)) {
      res.labelPosRatio = 0.75;
    } else if (/\bat start\b/i.test(optsStr)) {
      res.labelPosRatio = 0;
    } else if (/\bat end\b/i.test(optsStr)) {
      res.labelPosRatio = 1;
    }

    // Compound directional placement (must come before simple)
    const compoundRe =
      /\b(above\s+left|above\s+right|below\s+left|below\s+right)(?:\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in)?)?/i;
    const compoundMatch = optsStr.match(compoundRe);
    if (compoundMatch) {
      const dir = compoundMatch[1].replace(/\s+/g, ' ').toLowerCase() as LabelPosition;
      res.labelPosition = dir;
      if (compoundMatch[2]) {
        res.labelOffsetPt = this.parseLengthToPt(compoundMatch[2], compoundMatch[3]);
      }
      return res;
    }

    const simpleRe = /\b(above|below|left|right)(?:\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in)?)?/i;
    const simpleMatch = optsStr.match(simpleRe);
    if (simpleMatch) {
      res.labelPosition = simpleMatch[1].toLowerCase() as LabelPosition;
      if (simpleMatch[2]) {
        res.labelOffsetPt = this.parseLengthToPt(simpleMatch[2], simpleMatch[3]);
      }
      return res;
    }

    // Map anchor= to labelPosition
    const anchorMatch = optsStr.match(
      /\banchor\s*=\s*(north\s+east|north\s+west|south\s+east|south\s+west|north|south|east|west|center)\b/i
    );
    if (anchorMatch) {
      const a = anchorMatch[1].replace(/\s+/g, ' ').toLowerCase();
      const map: Record<string, LabelPosition> = {
        south: 'above',
        north: 'below',
        east: 'left',
        west: 'right',
        'south east': 'above left',
        'south west': 'above right',
        'north east': 'below left',
        'north west': 'below right',
        center: 'center'
      };
      if (map[a]) res.labelPosition = map[a];
    }

    return res;
  }

  private parseOptions(optsStr: string): {
    color?: string;
    rawColor?: string;
    fillColor?: string;
    rawFillColor?: string;
    fillOpacity?: number;
    strokeNone?: boolean;
    thickness?: number;
    lineStyle?: LineStyleType;
    arrowStyle?: boolean;
    arrowEnd?: ArrowEndStyle;
    arrowHead?: ArrowHeadType;
    fontSize?: number;
    cornerRadiusPt?: number;
    rotation?: number;
    gridStep?: number;
    nodeBoxed?: boolean;
    labelPosition?: LabelPosition;
    labelOffsetPt?: number;
    labelPosRatio?: number;
  } {
    if (!optsStr) return {};
    const res: ReturnType<typeof this.parseOptions> = {};

    // fill=
    const fillMatch = optsStr.match(/\bfill\s*=\s*(?:\{([^}]+)\}|([a-zA-Z0-9!#_:-]+))/i);
    if (fillMatch) {
      const fillVal = (fillMatch[1] ?? fillMatch[2]).trim();
      if (fillVal.toLowerCase() === 'none') {
        res.fillColor = undefined;
        res.rawFillColor = 'none';
      } else {
        const parsedFill = this.parseTikzColor(fillVal);
        if (parsedFill) {
          res.fillColor = parsedFill.hex;
          res.rawFillColor = parsedFill.raw;
        }
      }
    }

    // fill opacity= / opacity=
    const fillOpMatch =
      optsStr.match(/\bfill\s+opacity\s*=\s*(\d+(?:\.\d+)?)/i) ??
      optsStr.match(/\bopacity\s*=\s*(\d+(?:\.\d+)?)/i);
    if (fillOpMatch) {
      const op = parseFloat(fillOpMatch[1]);
      if (Number.isFinite(op)) res.fillOpacity = Math.max(0, Math.min(1, op));
    }

    // draw=
    const drawColorMatch = optsStr.match(/\bdraw\s*=\s*(?:\{([^}]+)\}|([a-zA-Z0-9!#_:-]+))/i);
    if (drawColorMatch) {
      const drawVal = (drawColorMatch[1] ?? drawColorMatch[2]).trim();
      if (drawVal.toLowerCase() === 'none') {
        res.strokeNone = true;
      } else {
        const parsedDraw = this.parseTikzColor(drawVal);
        if (parsedDraw) {
          res.color = parsedDraw.hex;
          res.rawColor = parsedDraw.raw;
          res.nodeBoxed = true;
        }
      }
    } else if (/(?:^|,)\s*draw\s*(?:,|$)/i.test(optsStr)) {
      res.nodeBoxed = true;
    }

    // text= / color=
    const colorMatch =
      optsStr.match(/\bcolor\s*=\s*(?:\{([^}]+)\}|([a-zA-Z0-9!#_:-]+))/i) ??
      optsStr.match(/\btext\s*=\s*(?:\{([^}]+)\}|([a-zA-Z0-9!#_:-]+))/i);
    if (colorMatch) {
      const colorVal = colorMatch[1] ?? colorMatch[2];
      const parsedColor = this.parseTikzColor(colorVal);
      if (parsedColor) {
        res.color = parsedColor.hex;
        res.rawColor = parsedColor.raw;
      }
    } else if (!res.color) {
      // Bare color token (ignoring values inside key=val)
      const tokens = optsStr.split(/,+/);
      for (const rawTok of tokens) {
        const token = rawTok.trim();
        if (!token || token.includes('=')) continue;
        const parsedColor = this.parseTikzColor(token);
        if (parsedColor) {
          res.color = parsedColor.hex;
          res.rawColor = parsedColor.raw;
          break;
        }
      }
    }

    // line width / thickness presets
    const widthMatch = optsStr.match(/line\s*width\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in)?/i);
    if (widthMatch) {
      const pt = this.parseLengthToPt(widthMatch[1], widthMatch[2]);
      if (pt !== undefined) res.thickness = Number(pt.toFixed(2));
    } else if (/\bultra thick\b/i.test(optsStr)) res.thickness = 3.0;
    else if (/\bvery thick\b/i.test(optsStr)) res.thickness = 2.0;
    else if (/\bthick\b/i.test(optsStr)) res.thickness = 1.5;
    else if (/\bsemithick\b/i.test(optsStr)) res.thickness = 1.2;
    else if (/\bvery thin\b/i.test(optsStr)) res.thickness = 0.4;
    else if (/\bultra thin\b/i.test(optsStr)) res.thickness = 0.2;
    else if (/\bthin\b/i.test(optsStr)) res.thickness = 0.8;

    // line styles
    if (/\bcrosses\b/i.test(optsStr)) {
      res.lineStyle = 'crossed';
    } else if (/\bdashdot(ted)?\b/i.test(optsStr)) {
      res.lineStyle = 'dashdotted';
    } else if (/\bdotted\b/i.test(optsStr)) {
      res.lineStyle = 'dotted';
    } else if (/\bdashed\b/i.test(optsStr)) {
      res.lineStyle = 'dashed';
    } else if (/\bdouble\b/i.test(optsStr)) {
      res.lineStyle = 'double';
    } else if (/\bsolid\b/i.test(optsStr)) {
      res.lineStyle = 'solid';
    }

    // Arrow tips (ordered most-specific first!)
    if (/\|<->\|/.test(optsStr)) {
      res.arrowEnd = 'measure';
      res.arrowStyle = true;
    } else if (
      /<->/.test(optsStr) ||
      /stealth-stealth/i.test(optsStr) ||
      /latex-latex/i.test(optsStr) ||
      /\{?Stealth(?:\[[^\]]*\])?\}?-\{?Stealth/i.test(optsStr) ||
      /<=>/.test(optsStr)
    ) {
      res.arrowEnd = 'both';
      res.arrowStyle = true;
    } else if (/\|->/.test(optsStr)) {
      res.arrowEnd = 'bar-end';
      res.arrowStyle = true;
    } else if (
      /(?:^|,|\s)<-(?!>)/.test(optsStr) ||
      /(?:^|,|\s)(?:stealth|latex|Triangle)-\s*(?:,|$)/i.test(optsStr) ||
      /\{Stealth(?:\[[^\]]*\])?\}-\s*(?:,|$)/i.test(optsStr)
    ) {
      res.arrowEnd = 'start';
      res.arrowStyle = true;
    } else if (
      /(?<!<)->/.test(optsStr) ||
      /-stealth/i.test(optsStr) ||
      /Triangle/i.test(optsStr) ||
      /-latex/i.test(optsStr) ||
      /->>/.test(optsStr) ||
      /-\{?Stealth/i.test(optsStr)
    ) {
      res.arrowEnd = 'end';
      res.arrowStyle = true;
    }

    if (/Triangle/i.test(optsStr)) res.arrowHead = 'triangle';
    else if (/latex/i.test(optsStr)) res.arrowHead = 'latex';
    else if (/stealth/i.test(optsStr)) res.arrowHead = 'stealth';
    else if (res.arrowStyle) res.arrowHead = 'standard';

    // rounded corners
    const rcMatch = optsStr.match(
      /\brounded\s+corners(?:\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in)?)?/i
    );
    if (rcMatch) {
      res.cornerRadiusPt = rcMatch[1] ? (this.parseLengthToPt(rcMatch[1], rcMatch[2]) ?? 4) : 4;
    }

    // rotate=
    const rotMatch = optsStr.match(/\brotate\s*=\s*(-?\d+(?:\.\d+)?)/i);
    if (rotMatch) {
      const deg = parseFloat(rotMatch[1]);
      if (Number.isFinite(deg)) res.rotation = ((deg % 360) + 360) % 360;
    }

    // step=
    const stepMatch = optsStr.match(/\bstep\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm|in)?/i);
    if (stepMatch) {
      const val = parseFloat(stepMatch[1]);
      if (Number.isFinite(val)) {
        res.gridStep = val * unitFactor(stepMatch[2], 'cm');
      }
    }

    // font size
    const scaleMatch = optsStr.match(/\bscale\s*=\s*(\d+(?:\.\d+)?)/i);
    const fontsizeMatch =
      optsStr.match(/fontsize\s*=\s*\{?(\d+)/i) ?? optsStr.match(/\\fontsize\{(\d+)\}/i);
    if (scaleMatch) {
      res.fontSize = Math.round(12 * parseFloat(scaleMatch[1]));
    } else if (fontsizeMatch) {
      res.fontSize = parseInt(fontsizeMatch[1], 10);
    } else if (optsStr.includes('\\Huge')) res.fontSize = 30;
    else if (optsStr.includes('\\huge')) res.fontSize = 24;
    else if (optsStr.includes('\\LARGE')) res.fontSize = 20;
    else if (optsStr.includes('\\Large')) res.fontSize = 18;
    else if (optsStr.includes('\\large')) res.fontSize = 14;
    else if (optsStr.includes('\\normalsize')) res.fontSize = 12;
    else if (optsStr.includes('\\small')) res.fontSize = 10;
    else if (optsStr.includes('\\footnotesize')) res.fontSize = 9;
    else if (optsStr.includes('\\scriptsize')) res.fontSize = 8;
    else if (optsStr.includes('\\tiny')) res.fontSize = 6;

    // node placement
    const placement = this.parseNodePlacement(optsStr);
    if (placement.labelPosition) res.labelPosition = placement.labelPosition;
    if (placement.labelOffsetPt !== undefined) res.labelOffsetPt = placement.labelOffsetPt;
    if (placement.labelPosRatio !== undefined) res.labelPosRatio = placement.labelPosRatio;

    return res;
  }

  private stripComments(source: string): string {
    return stripLatexComments(source);
  }

  private formatLabelForParse(rawLabel: string): {
    label: string;
    bold: boolean;
    italic: boolean;
    math: boolean;
    fontSize?: number;
  } {
    let label = rawLabel.trim();
    if (label.startsWith('{') && label.endsWith('}')) {
      label = label.slice(1, -1).trim();
    }

    let bold = false;
    let italic = false;

    if (label.includes('\\textbf{')) {
      bold = true;
      label = label.replace(/\\textbf\{([^}]+)\}/g, '$1');
    }
    if (label.includes('\\textit{')) {
      italic = true;
      label = label.replace(/\\textit\{([^}]+)\}/g, '$1');
    }

    let fontSize: number | undefined;
    const fontMacros: Record<string, number> = {
      '\\Huge': 30,
      '\\huge': 24,
      '\\LARGE': 20,
      '\\Large': 18,
      '\\large': 14,
      '\\normalsize': 12,
      '\\small': 10,
      '\\footnotesize': 9,
      '\\scriptsize': 8,
      '\\tiny': 6
    };
    for (const [macro, size] of Object.entries(fontMacros)) {
      if (label.includes(macro)) {
        fontSize = size;
        label = label.replace(new RegExp(`\\${macro}\\b\\s*`, 'g'), '');
        break;
      }
    }

    let math = label.includes('$');
    if (!label.includes('$') && /\\[a-zA-Z]+|[_^]/.test(label)) {
      label = `$${label}$`;
      math = true;
    }

    return { label, bold, italic, math, fontSize };
  }

  private findTemplate(name: string) {
    return AssetsManager.getAllTemplates().find(t => t.name === name);
  }

  private makeWire(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    optsStyle?: ReturnType<typeof this.parseOptions>,
    labelInfo?: {
      label: string;
      opts: string;
    },
    overrideName?: string
  ): EditorElement {
    let name = overrideName ?? 'Wire';
    if (!overrideName) {
      if (optsStyle?.arrowEnd === 'measure') name = 'Dimension';
      else if (optsStyle?.arrowEnd === 'both') name = 'Double arrow';
      else if (
        optsStyle?.arrowEnd === 'end' ||
        optsStyle?.arrowEnd === 'start' ||
        optsStyle?.arrowEnd === 'bar-end'
      ) {
        name = 'Arrow';
      }
    }

    const wire =
      this.findTemplate(name) ??
      AssetsManager.getCoreComponents().find(t => t.name === 'Wire') ??
      AssetsManager.getCoreComponents().find(t => t.type === 'wire');
    if (!wire) {
      throw new Error(`Core component '${name}' not found`);
    }

    const lineStyle = optsStyle?.lineStyle;
    let label = '';
    let bold = false;
    let italic = false;
    let math = false;
    let fontSize = optsStyle?.fontSize ?? this.defaultStyle.fontSize;
    let labelPosition = optsStyle?.labelPosition;
    let labelOffsetPt = optsStyle?.labelOffsetPt;
    let labelPosRatio = optsStyle?.labelPosRatio;

    if (labelInfo && labelInfo.label.trim()) {
      const parsedL = this.formatLabelForParse(labelInfo.label);
      label = parsedL.label;
      bold = parsedL.bold;
      italic = parsedL.italic;
      math = parsedL.math;
      if (parsedL.fontSize) fontSize = parsedL.fontSize;
      const nodeOpts = this.parseOptions(labelInfo.opts);
      if (nodeOpts.labelPosition) labelPosition = nodeOpts.labelPosition;
      if (nodeOpts.labelOffsetPt !== undefined) labelOffsetPt = nodeOpts.labelOffsetPt;
      if (nodeOpts.labelPosRatio !== undefined) labelPosRatio = nodeOpts.labelPosRatio;
      if (nodeOpts.fontSize) fontSize = nodeOpts.fontSize;
    }

    const style: EditorElementStyle = {
      ...this.defaultStyle,
      bold,
      italic,
      math,
      fontSize,
      color: optsStyle?.color ?? this.defaultStyle.color,
      rawColor: optsStyle?.rawColor,
      thickness: optsStyle?.thickness ?? this.defaultStyle.thickness,
      lineStyle,
      arrowStyle: optsStyle?.arrowStyle,
      arrowEnd: optsStyle?.arrowEnd,
      arrowHead: optsStyle?.arrowHead,
      labelPosition,
      labelOffsetPt,
      labelPosRatio
    };

    const svgMarkup =
      name === 'Wire' && lineStyle ? AssetsManager.getWireSvgMarkup(lineStyle) : wire.svgMarkup;
    const tikzCommand =
      name === 'Wire' && lineStyle ? AssetsManager.getWireTikzCommand(lineStyle) : wire.tikzCommand;

    return {
      id: this.createId(),
      type: 'wire',
      name,
      x: this.toCanvasX(x1),
      y: this.toCanvasY(y1),
      x2: this.toCanvasX(x2),
      y2: this.toCanvasY(y2),
      label,
      rotation: 0,
      style,
      svgMarkup,
      tikzCommand
    };
  }

  private makeNode(
    name: 'Filled node' | 'Open node' | 'Circle' | 'Filled Circle',
    x: number,
    y: number,
    rawLabel = '',
    radius?: number,
    optsStyle?: ReturnType<typeof this.parseOptions>,
    nodeOptsStr = ''
  ): EditorElement {
    const template = AssetsManager.getCoreComponents().find(t => t.name === name);
    if (!template) {
      throw new Error(`Core component '${name}' not found`);
    }

    const parsedLabel = rawLabel ? this.formatLabelForParse(rawLabel) : null;
    const nodeOpts = nodeOptsStr ? this.parseOptions(nodeOptsStr) : {};

    const style: EditorElementStyle = {
      ...this.defaultStyle,
      bold: parsedLabel?.bold ?? false,
      italic: parsedLabel?.italic ?? false,
      math: parsedLabel?.math ?? false,
      fontSize: nodeOpts.fontSize ?? parsedLabel?.fontSize ?? this.defaultStyle.fontSize,
      color: optsStyle?.color ?? '',
      rawColor: optsStyle?.rawColor,
      fillColor: optsStyle?.fillColor,
      rawFillColor: optsStyle?.rawFillColor,
      fillOpacity: optsStyle?.fillOpacity,
      strokeNone: optsStyle?.strokeNone,
      lineStyle: optsStyle?.lineStyle,
      thickness: optsStyle?.thickness ?? this.defaultStyle.thickness,
      labelPosition: nodeOpts.labelPosition,
      labelOffsetPt: nodeOpts.labelOffsetPt
    };

    return {
      id: this.createId(),
      type: 'component',
      name,
      x: this.toCanvasX(x),
      y: this.toCanvasY(y),
      label: parsedLabel?.label ?? '',
      rotation: 0,
      radius: radius ?? (name.toLowerCase().includes('circle') ? 12.0 : 2.0),
      style,
      svgMarkup: template.svgMarkup,
      tikzCommand: template.tikzCommand
    };
  }

  private makeText(
    x: number,
    y: number,
    rawLabel: string,
    optsStyle?: ReturnType<typeof this.parseOptions>
  ): EditorElement {
    const template = AssetsManager.getCoreComponents().find(t => t.name === 'Text');
    if (!template) {
      throw new Error("Core component 'Text' not found");
    }
    const parsedLabel = this.formatLabelForParse(rawLabel);

    const style: EditorElementStyle = {
      ...this.defaultStyle,
      math: parsedLabel.math,
      bold: parsedLabel.bold,
      italic: parsedLabel.italic,
      color: optsStyle?.color ?? this.defaultStyle.color,
      rawColor: optsStyle?.rawColor,
      fillColor: optsStyle?.fillColor,
      rawFillColor: optsStyle?.rawFillColor,
      fillOpacity: optsStyle?.fillOpacity,
      nodeBoxed: optsStyle?.nodeBoxed,
      cornerRadiusPt: optsStyle?.cornerRadiusPt,
      fontSize: optsStyle?.fontSize ?? parsedLabel.fontSize ?? this.defaultStyle.fontSize,
      labelPosition: optsStyle?.labelPosition,
      labelOffsetPt: optsStyle?.labelOffsetPt
    };

    return {
      id: this.createId(),
      type: 'text',
      name: 'Text',
      x: this.toCanvasX(x),
      y: this.toCanvasY(y),
      label: parsedLabel.label,
      rotation: optsStyle?.rotation ?? 0,
      style,
      svgMarkup: template.svgMarkup,
      tikzCommand: template.tikzCommand
    };
  }

  private splitTikzStatements(source: string): string[] {
    const statements: string[] = [];
    let current = '';
    let braceDepth = 0;
    let bracketDepth = 0;

    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (char === '\\' && i + 1 < source.length) {
        current += char + source[i + 1];
        i++;
        continue;
      }
      if (char === '{') braceDepth++;
      else if (char === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (char === '[') bracketDepth++;
      else if (char === ']') bracketDepth = Math.max(0, bracketDepth - 1);

      if (char === ';' && braceDepth === 0 && bracketDepth === 0) {
        statements.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    if (current.trim()) {
      statements.push(current);
    }
    return statements;
  }

  /**
   * Protects nested environments like \begin{axis}...\end{axis} as atomic passthrough blocks
   * so semicolon splitting never tears apart pgfplots or custom LaTeX environments.
   */
  private extractProtectedEnvironments(source: string): {
    cleaned: string;
    protectedBlocks: Map<string, string>;
  } {
    const protectedBlocks = new Map<string, string>();
    const envNames = ['axis', 'semilogxaxis', 'semilogyaxis', 'loglogaxis', 'polaraxis', 'tikzcd'];
    let cleaned = source;
    let idx = 0;

    for (const env of envNames) {
      const openRe = new RegExp(`\\\\begin\\{${env}\\}`, 'g');
      let m: RegExpExecArray | null;
      while ((m = openRe.exec(cleaned)) !== null) {
        const start = m.index;
        const closeToken = `\\end{${env}}`;
        const closeIdx = cleaned.indexOf(closeToken, start);
        if (closeIdx === -1) break;
        const end = closeIdx + closeToken.length;
        const block = cleaned.slice(start, end);
        const placeholder = `__TEXCORE_ENV_${idx++}__`;
        protectedBlocks.set(placeholder, block);
        cleaned = `${cleaned.slice(0, start)}${placeholder};${cleaned.slice(end)}`;
        openRe.lastIndex = start + placeholder.length + 1;
      }
    }

    return { cleaned, protectedBlocks };
  }

  private parseGenericDrawPath(
    stmt: string,
    drawCmd: string,
    optsStr: string,
    bodyStr: string,
    currentShift: { x: number; y: number },
    namedCoords: Map<string, { x: number; y: number }>
  ): EditorElement | null {
    const optsStyle = this.parseOptions(optsStr);
    if (drawCmd === 'fill') {
      optsStyle.strokeNone = true;
      if (!optsStyle.fillColor && optsStyle.color) {
        optsStyle.fillColor = optsStyle.color;
        optsStyle.rawFillColor = optsStyle.rawColor;
      }
    }

    const points: { x: number; y: number }[] = [];
    let lastPt: { x: number; y: number } | undefined;
    let closed = false;
    let orthogonalDir: 'vh' | 'hv' | undefined;
    let inlineLabel: { label: string; opts: string } | undefined;
    let sawConnector = false;

    let pos = 0;
    const len = bodyStr.length;
    const skipWs = () => {
      while (pos < len && /\s/.test(bodyStr[pos])) pos++;
    };

    const readBalanced = (openCh: string, closeCh: string): string | null => {
      if (bodyStr[pos] !== openCh) return null;
      let depth = 0;
      const start = pos;
      while (pos < len) {
        const ch = bodyStr[pos];
        if (ch === '\\' && pos + 1 < len) {
          pos += 2;
          continue;
        }
        if (ch === openCh) depth++;
        else if (ch === closeCh) {
          depth--;
          if (depth === 0) {
            pos++;
            return bodyStr.slice(start + 1, pos - 1);
          }
        }
        pos++;
      }
      return null;
    };

    while (pos < len) {
      skipWs();
      if (pos >= len) break;

      const rest = bodyStr.slice(pos);

      // Connector tokens
      if (rest.startsWith('--')) {
        sawConnector = true;
        pos += 2;
        continue;
      }
      if (rest.startsWith('|-')) {
        sawConnector = true;
        orthogonalDir = 'vh';
        pos += 2;
        continue;
      }
      if (rest.startsWith('-|')) {
        sawConnector = true;
        orthogonalDir = 'hv';
        pos += 2;
        continue;
      }
      if (/^cycle\b/.test(rest)) {
        closed = true;
        pos += 5;
        continue;
      }

      // Inline coordinate (Name)
      if (/^coordinate\b/.test(rest)) {
        pos += 10;
        skipWs();
        if (bodyStr[pos] === '[') readBalanced('[', ']');
        skipWs();
        if (bodyStr[pos] === '(') {
          const name = readBalanced('(', ')')?.trim();
          if (name && lastPt) namedCoords.set(name, lastPt);
        }
        continue;
      }

      // Inline node[...] (name) {text}
      if (/^node\b/.test(rest)) {
        pos += 4;
        skipWs();
        let nodeOpts = '';
        if (bodyStr[pos] === '[') {
          nodeOpts = readBalanced('[', ']') ?? '';
        }
        skipWs();
        if (bodyStr[pos] === '(') {
          readBalanced('(', ')');
          skipWs();
        }
        if (bodyStr[pos] === '{') {
          const text = readBalanced('{', '}') ?? '';
          if (!inlineLabel) {
            inlineLabel = { label: text, opts: nodeOpts };
          }
          continue;
        }
        return null;
      }

      // Relative prefix + / ++
      let prefix = '';
      if (rest.startsWith('++')) {
        prefix = '++';
        pos += 2;
        skipWs();
      } else if (rest.startsWith('+')) {
        prefix = '+';
        pos += 1;
        skipWs();
      }

      if (bodyStr[pos] === '(') {
        const inner = readBalanced('(', ')');
        if (inner === null) return null;
        // Disconnected move-to subpath (coordinate following another coordinate with no connector)
        // must NOT be falsely joined into a single continuous Polyline.
        if (points.length > 0 && !sawConnector) {
          return null;
        }
        const parsed = parseTikzPoint(`${prefix}(${inner})`, currentShift, namedCoords, lastPt);
        if (!parsed) return null;
        points.push(parsed.point);
        sawConnector = false;
        if (parsed.updatesCurrent || !lastPt) {
          lastPt = parsed.point;
        }
        continue;
      }

      // Unrecognized path operation (e.g., controls, arc, plot, to[...])
      return null;
    }

    if (points.length < 2) return null;

    // 2-point simple segment -> Wire / Arrow / Double arrow / Dimension / Orthogonal wire
    if (points.length === 2 && !closed) {
      if (orthogonalDir) {
        const elem = this.makeWire(
          points[0].x,
          points[0].y,
          points[1].x,
          points[1].y,
          optsStyle,
          inlineLabel,
          'Orthogonal wire'
        );
        elem.style.orthogonalDir = orthogonalDir;
        return elem;
      }
      return this.makeWire(
        points[0].x,
        points[0].y,
        points[1].x,
        points[1].y,
        optsStyle,
        inlineLabel
      );
    }

    // 3+ points or closed polygon -> single editable Polyline element!
    const canvasPoints = points.map(p => ({
      x: this.toCanvasX(p.x),
      y: this.toCanvasY(p.y)
    }));
    const avgX = canvasPoints.reduce((s, p) => s + p.x, 0) / canvasPoints.length;
    const avgY = canvasPoints.reduce((s, p) => s + p.y, 0) / canvasPoints.length;

    let label = '';
    let bold = false;
    let italic = false;
    let math = false;
    let fontSize = optsStyle.fontSize ?? this.defaultStyle.fontSize;
    let labelPosition = optsStyle.labelPosition;
    let labelOffsetPt = optsStyle.labelOffsetPt;

    if (inlineLabel && inlineLabel.label.trim()) {
      const parsedL = this.formatLabelForParse(inlineLabel.label);
      label = parsedL.label;
      bold = parsedL.bold;
      italic = parsedL.italic;
      math = parsedL.math;
      if (parsedL.fontSize) fontSize = parsedL.fontSize;
      const nOpts = this.parseOptions(inlineLabel.opts);
      if (nOpts.labelPosition) labelPosition = nOpts.labelPosition;
      if (nOpts.labelOffsetPt !== undefined) labelOffsetPt = nOpts.labelOffsetPt;
    }

    const baseWire = AssetsManager.getCoreComponents().find(t => t.name === 'Wire');

    return {
      id: this.createId(),
      type: 'polyline',
      name: closed ? 'Polygon' : 'Polyline',
      x: avgX,
      y: avgY,
      points: canvasPoints,
      closed,
      label,
      rotation: 0,
      style: {
        ...this.defaultStyle,
        bold,
        italic,
        math,
        fontSize,
        color: optsStyle.color ?? this.defaultStyle.color,
        rawColor: optsStyle.rawColor,
        fillColor: optsStyle.fillColor,
        rawFillColor: optsStyle.rawFillColor,
        fillOpacity: optsStyle.fillOpacity,
        strokeNone: optsStyle.strokeNone,
        thickness: optsStyle.thickness ?? this.defaultStyle.thickness,
        lineStyle: optsStyle.lineStyle,
        arrowStyle: optsStyle.arrowStyle,
        arrowEnd: optsStyle.arrowEnd,
        arrowHead: optsStyle.arrowHead,
        labelPosition,
        labelOffsetPt
      },
      svgMarkup: baseWire?.svgMarkup ?? '',
      tikzCommand: ''
    };
  }

  public parse(source: string): TikzParseResult {
    const parsedElements: EditorElement[] = [];
    const preambleLines: string[] = [];
    const passthroughStatements: string[] = [];
    const beginMatch = source.match(/\\begin\{tikzpicture\}(\[[^\]]*\])?/);
    const pictureOptions = beginMatch?.[1] ?? '';

    const rawNoComments = this.stripComments(source);
    const rawLines = rawNoComments.split(/\r?\n/);
    const bodyLines: string[] = [];
    for (let li = 0; li < rawLines.length; li++) {
      const trimmed = rawLines[li].trim();
      if (
        trimmed.startsWith('\\tikzset') ||
        trimmed.startsWith('\\definecolor') ||
        trimmed.startsWith('\\newcommand') ||
        trimmed.startsWith('\\pgfplotsset')
      ) {
        const declLines: string[] = [trimmed];
        let depth = 0;
        const countBraces = (s: string) => {
          for (let ci = 0; ci < s.length; ci++) {
            if (s[ci] === '\\') {
              ci++;
              continue;
            }
            if (s[ci] === '{') depth++;
            else if (s[ci] === '}') depth--;
          }
        };
        countBraces(trimmed);
        while (depth > 0 && li + 1 < rawLines.length) {
          li++;
          const nextTrimmed = rawLines[li].trim();
          declLines.push(nextTrimmed);
          countBraces(nextTrimmed);
        }
        preambleLines.push(declLines.join('\n').replace(/;\s*$/, ''));
        continue;
      }
      bodyLines.push(rawLines[li]);
    }

    const { cleaned: protectedSource, protectedBlocks } = this.extractProtectedEnvironments(
      bodyLines.join('\n')
    );

    const rawCleaned = expandForeachLoops(protectedSource);
    const cleaned = rawCleaned
      .replace(/\\begin\{tikzpicture\}(\[[^\]]*\])?/g, '')
      .replace(/\\end\{tikzpicture\}/g, '')
      .replace(/\\usepackage(?:\s*\[[^\]]*\])?\s*\{[^}]+\}/g, '')
      .replace(/\\usetikzlibrary\s*\{[^}]+\}/g, '');

    const namedCoords = new Map<string, { x: number; y: number }>();

    // Pre-pass for named coordinates: \coordinate (A) at (x,y);
    const coordMatches = cleaned.matchAll(
      /\\coordinate(?:\s*\[[^\]]*\])?\s*\(\s*([A-Za-z0-9_:-]+)\s*\)\s*at\s*(\([^)]+\))\s*;/g
    );
    for (const match of coordMatches) {
      const pt = resolveTikzPoint(match[2], { x: 0, y: 0 }, namedCoords);
      if (pt) namedCoords.set(match[1], pt);
    }

    // Node pre-pass for named nodes
    const nodeCoordMatches = cleaned.matchAll(
      /\\node(?:\s*\[[^\]]*\])?\s*(?:\(\s*([A-Za-z0-9_:-]+)\s*\)\s*)?at\s*(\([^)]+\))(?:\s*\(\s*([A-Za-z0-9_:-]+)\s*\))?/g
    );
    for (const match of nodeCoordMatches) {
      const name = match[1] || match[3];
      if (name) {
        const pt = resolveTikzPoint(match[2], { x: 0, y: 0 }, namedCoords);
        if (pt) namedCoords.set(name, pt);
      }
    }

    const shifts: { x: number; y: number }[] = [{ x: 0, y: 0 }];
    const statements = this.splitTikzStatements(cleaned);

    for (const rawStmt of statements) {
      const stmt = rawStmt.replace(/\s+/g, ' ').trim();
      if (
        !stmt ||
        stmt.startsWith('\\usepackage') ||
        stmt.startsWith('\\usetikzlibrary') ||
        stmt.startsWith('\\begin{tikzpicture}') ||
        stmt.startsWith('\\end{tikzpicture}')
      ) {
        continue;
      }

      // Restore protected nested environments
      if (protectedBlocks.has(stmt)) {
        passthroughStatements.push(protectedBlocks.get(stmt) ?? stmt);
        continue;
      }

      const currentShift = shifts[shifts.length - 1];

      const scopeMatch = stmt.match(
        /^\\begin\{scope\}\s*\[shift=\{\(\s*([^,]+)\s*,\s*([^)]+)\s*\)\}\]/
      );
      if (scopeMatch) {
        const sx = evalTikzMath(scopeMatch[1], 'cm');
        const sy = evalTikzMath(scopeMatch[2], 'cm');
        shifts.push({
          x: currentShift.x + (sx ?? 0),
          y: currentShift.y + (sy ?? 0)
        });
        continue;
      }
      if (stmt.startsWith('\\end{scope}')) {
        if (shifts.length > 1) shifts.pop();
        continue;
      }

      // Skip pure \coordinate declarations (already indexed)
      if (/^\\coordinate\b/.test(stmt)) {
        continue;
      }

      // 0.5. CircuiTikZ node components: ground, op amp, npn, nmos
      const circuitNodeMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*node\s*\[\s*(ground|op amp|npn|nmos)([^\]]*)\]\s*\{((?:[^{}]|\{[^{}]*\})*)\}/
      );
      if (circuitNodeMatch) {
        const point = resolveTikzPoint(circuitNodeMatch[2], currentShift, namedCoords);
        const tokenToName: Record<string, string> = {
          ground: 'Ground',
          'op amp': 'Op-Amp',
          npn: 'NPN Transistor',
          nmos: 'MOSFET'
        };
        const tplName = tokenToName[circuitNodeMatch[3]];
        const tpl = this.findTemplate(tplName);
        if (point && tpl) {
          const optsStyle = this.parseOptions(
            `${circuitNodeMatch[1] ?? ''}, ${circuitNodeMatch[4] ?? ''}`
          );
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: tpl.name,
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            label: circuitNodeMatch[5] ?? '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: tpl.svgMarkup,
            tikzCommand: tpl.tikzCommand
          });
          continue;
        }
      }

      // 0.6. Logic gates, Flowchart & Automata node shapes (before generic \node rule!)
      const shapedNodeMatch = stmt.match(
        /^\\node(?:\s*\[([^\]]*)\])?(?:\s*\(([A-Za-z0-9_:-]+)\))?\s*at\s*(\([^)]+\))\s*(?:(?:\(([A-Za-z0-9_:-]+)\))?\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/
      );
      if (shapedNodeMatch) {
        const nodeOpts = shapedNodeMatch[1] ?? '';
        const shapeNameMap: [RegExp, string][] = [
          [/\bnand gate US\b/, 'NAND Gate'],
          [/\bnor gate US\b/, 'NOR Gate'],
          [/\bxnor gate US\b/, 'XNOR Gate'],
          [/\bxor gate US\b/, 'XOR Gate'],
          [/\band gate US\b/, 'AND Gate'],
          [/\bor gate US\b/, 'OR Gate'],
          [/\bnot gate US\b/, 'NOT Gate'],
          [/\bstate\b.*\binitial\b|\binitial\b.*\bstate\b/, 'Initial state'],
          [/\bstate\b.*\baccepting\b|\baccepting\b.*\bstate\b/, 'Accepting state'],
          [/\bstate\b/, 'State'],
          [/\bcylinder\b/, 'Database'],
          [/\bcloud\b/, 'Cloud'],
          [/\brounded corners\b/, 'Start/End'],
          [/\bdiamond\b/, 'Decision'],
          [/\btrapezium\b/, 'Input/Output'],
          [/\bcircle\b.*\bminimum size\b|\bminimum size\b.*\bcircle\b/, 'State circle'],
          [/\bminimum width\b.*\bminimum height\b/, 'Process']
        ];
        const matchedShape = shapeNameMap.find(([re]) => re.test(nodeOpts));
        if (matchedShape) {
          const point = resolveTikzPoint(shapedNodeMatch[3], currentShift, namedCoords);
          const tpl = this.findTemplate(matchedShape[1]);
          if (point && tpl) {
            const optsStyle = this.parseOptions(nodeOpts);
            parsedElements.push({
              id: this.createId(),
              type: 'component',
              name: tpl.name,
              x: this.toCanvasX(point.x),
              y: this.toCanvasY(point.y),
              label: shapedNodeMatch[5] ?? '',
              rotation: optsStyle.rotation ?? 0,
              style: {
                ...this.defaultStyle,
                color: optsStyle.color ?? this.defaultStyle.color,
                rawColor: optsStyle.rawColor,
                fillColor: optsStyle.fillColor,
                rawFillColor: optsStyle.rawFillColor,
                fillOpacity: optsStyle.fillOpacity,
                thickness: optsStyle.thickness ?? this.defaultStyle.thickness
              },
              svgMarkup: tpl.svgMarkup,
              tikzCommand: tpl.tikzCommand
            });
            continue;
          }
        }
      }

      // 0.7. Triangle component: \draw ... (x, y) +(0,0.4) -- +(-0.4,-0.3) -- +(0.4,-0.3) -- cycle
      const triMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\(\s*0\s*,\s*0\.4\s*\)\s*--\s*\+\(\s*-0\.4\s*,\s*-0\.3\s*\)\s*--\s*\+\(\s*0\.4\s*,\s*-0\.3\s*\)\s*--\s*cycle/
      );
      if (triMatch) {
        const point = resolveTikzPoint(triMatch[2], currentShift, namedCoords);
        const triTpl = AssetsManager.getCoreComponents().find(c => c.name === 'Triangle');
        if (point && triTpl) {
          const optsStyle = this.parseOptions(triMatch[1] ?? '');
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Triangle',
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            label: '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              fillColor: optsStyle.fillColor,
              rawFillColor: optsStyle.rawFillColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: triTpl.svgMarkup,
            tikzCommand: triTpl.tikzCommand
          });
          continue;
        }
      }

      // 0.8. Right angle marker
      const raMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\(\s*0\.25\s*,\s*0\s*\)\s*--\s*\+\(\s*0\.25\s*,\s*0\.25\s*\)\s*--\s*\+\(\s*0\s*,\s*0\.25\s*\)/
      );
      if (raMatch) {
        const point = resolveTikzPoint(raMatch[2], currentShift, namedCoords);
        const tpl = this.findTemplate('Right angle');
        if (point && tpl) {
          const optsStyle = this.parseOptions(raMatch[1] ?? '');
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Right angle',
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            label: '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: tpl.svgMarkup,
            tikzCommand: tpl.tikzCommand
          });
          continue;
        }
      }

      // 0.9. Cross marker: \draw[...] (x, y) +(-0.12,-0.12) -- +(0.12,0.12) +(-0.12,0.12) -- +(0.12,-0.12)
      const crossMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\(\s*-0\.12\s*,\s*-0\.12\s*\)\s*--\s*\+\(\s*0\.12\s*,\s*0\.12\s*\)\s*\+\(\s*-0\.12\s*,\s*0\.12\s*\)\s*--\s*\+\(\s*0\.12\s*,\s*-0\.12\s*\)/
      );
      if (crossMatch) {
        const point = resolveTikzPoint(crossMatch[2], currentShift, namedCoords);
        const tpl = this.findTemplate('Cross marker');
        if (point && tpl) {
          const optsStyle = this.parseOptions(crossMatch[1] ?? '');
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Cross marker',
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            label: '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: tpl.svgMarkup,
            tikzCommand: tpl.tikzCommand
          });
          continue;
        }
      }

      // 1. Anchored \node matching
      const nodeMatch = stmt.match(
        /^\\node(?:\s*\[([^\]]*)\])?(?:\s*\(([A-Za-z0-9_:-]+)\))?\s*at\s*(\([^)]+\))\s*(?:(?:\(([A-Za-z0-9_:-]+)\))?\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/
      );
      if (nodeMatch) {
        const point = resolveTikzPoint(nodeMatch[3], currentShift, namedCoords);
        if (point) {
          const optsStyle = this.parseOptions(nodeMatch[1] ?? '');
          parsedElements.push(this.makeText(point.x, point.y, nodeMatch[5], optsStyle));
        }
        continue;
      }

      // 2. Circle matching (with unit-accurate radius and trailing node[...] {label})
      const circleMatch = stmt.match(
        /^\\(filldraw|fill|draw)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*circle\s*(?:\(\s*([^)]+?)\s*\)|\[\s*radius\s*=\s*([^\]]+?)\s*\])(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/
      );
      if (circleMatch) {
        const point = resolveTikzPoint(circleMatch[3], currentShift, namedCoords);
        if (point) {
          const rawRadiusExpr = (circleMatch[4] ?? circleMatch[5] ?? '').trim();
          const unitMatch = rawRadiusExpr.match(/(pt|cm|mm|in)\s*$/i);
          let parsedRadius: number | undefined;
          if (unitMatch) {
            const val = evalTikzMath(rawRadiusExpr, 'pt');
            if (val !== null) parsedRadius = Math.max(1.0, Number(val.toFixed(2)));
          } else {
            // Unitless TikZ circle radius is in cm!
            const val = evalTikzMath(rawRadiusExpr, 'cm');
            if (val !== null) {
              parsedRadius = Math.max(1.0, Number((val * PT_PER_CM).toFixed(2)));
            }
          }

          const isFilledCmd = circleMatch[1] === 'fill' || circleMatch[1] === 'filldraw';
          const isLarge = parsedRadius !== undefined && parsedRadius >= 6.0;
          let nodeName: 'Filled node' | 'Open node' | 'Circle' | 'Filled Circle';
          if (isFilledCmd) {
            nodeName = isLarge ? 'Filled Circle' : 'Filled node';
          } else {
            nodeName = isLarge ? 'Circle' : 'Open node';
          }

          const optsStyle = this.parseOptions(circleMatch[2] ?? '');
          if (circleMatch[1] === 'fill') {
            optsStyle.strokeNone = true;
          }
          const nodeOptsStr = circleMatch[6] ?? '';
          const nodeLabel = circleMatch[7] ?? '';
          parsedElements.push(
            this.makeNode(
              nodeName,
              point.x,
              point.y,
              nodeLabel,
              parsedRadius,
              optsStyle,
              nodeOptsStr
            )
          );
        }
        continue;
      }

      // 2.5. Ellipse matching
      const ellipseMatch = stmt.match(
        /^\\(filldraw|fill|draw)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*ellipse\s*(?:\(\s*([^\s)]+)\s+and\s+([^\s)]+)\s*\)|\[\s*x\s*radius\s*=\s*([^,\]]+)\s*,\s*y\s*radius\s*=\s*([^\]]+)\s*\])(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/
      );
      if (ellipseMatch) {
        const point = resolveTikzPoint(ellipseMatch[3], currentShift, namedCoords);
        const rx = evalTikzMath(ellipseMatch[4] ?? ellipseMatch[6], 'cm');
        const ry = evalTikzMath(ellipseMatch[5] ?? ellipseMatch[7], 'cm');
        const tpl = this.findTemplate('Ellipse');
        if (point && rx !== null && ry !== null && tpl) {
          const optsStyle = this.parseOptions(ellipseMatch[2] ?? '');
          if (ellipseMatch[1] === 'fill') optsStyle.strokeNone = true;
          const nodeLabel = ellipseMatch[9] ?? '';
          const parsedLabel = nodeLabel ? this.formatLabelForParse(nodeLabel) : null;
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Ellipse',
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            width: Number((rx * 2).toFixed(2)),
            height: Number((ry * 2).toFixed(2)),
            label: parsedLabel?.label ?? '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              fillColor: optsStyle.fillColor,
              rawFillColor: optsStyle.rawFillColor,
              fillOpacity: optsStyle.fillOpacity,
              strokeNone: optsStyle.strokeNone,
              lineStyle: optsStyle.lineStyle,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: tpl.svgMarkup,
            tikzCommand: tpl.tikzCommand
          });
          continue;
        }
      }

      // 2.6. Arc matching: \draw[...] (cx, cy) ++(start:r) arc (start:end:r) [node[...] {label}]
      const arcMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\+\(\s*([^:]+)\s*:\s*([^)]+)\s*\)\s*arc\s*\(\s*([^:]+)\s*:\s*([^:]+)\s*:\s*([^)]+)\s*\)(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/
      );
      if (arcMatch) {
        const center = resolveTikzPoint(arcMatch[2], currentShift, namedCoords);
        const startA = evalTikzMath(arcMatch[5], 'cm');
        const endA = evalTikzMath(arcMatch[6], 'cm');
        const rCm = evalTikzMath(arcMatch[7], 'cm');
        const tpl = this.findTemplate('Arc');
        if (center && startA !== null && endA !== null && rCm !== null && tpl) {
          const optsStyle = this.parseOptions(arcMatch[1] ?? '');
          const rawArcLabel = arcMatch[9] ?? '';
          const parsedArcLabel = rawArcLabel ? this.formatLabelForParse(rawArcLabel) : null;
          const arcNodeOpts = arcMatch[8] ? this.parseOptions(arcMatch[8]) : {};
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Arc',
            x: this.toCanvasX(center.x),
            y: this.toCanvasY(center.y),
            radius: Math.max(2, Number((rCm * PT_PER_CM).toFixed(2))),
            startAngle: startA,
            endAngle: endA,
            label: parsedArcLabel?.label ?? '',
            rotation: 0,
            style: {
              ...this.defaultStyle,
              bold: parsedArcLabel?.bold ?? false,
              italic: parsedArcLabel?.italic ?? false,
              math: parsedArcLabel?.math ?? false,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              lineStyle: optsStyle.lineStyle,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness,
              arrowStyle: optsStyle.arrowStyle,
              arrowEnd: optsStyle.arrowEnd,
              labelPosition: arcNodeOpts.labelPosition,
              labelOffsetPt: arcNodeOpts.labelOffsetPt,
              labelPosRatio: arcNodeOpts.labelPosRatio
            },
            svgMarkup: tpl.svgMarkup,
            tikzCommand: tpl.tikzCommand
          });
          continue;
        }
      }

      // 2.7. Grid matching: \draw[step=0.5, ...] (x1, y1) grid (x2, y2);
      const gridMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*grid\s*(\([^)]+\))/
      );
      if (gridMatch) {
        const p1 = resolveTikzPoint(gridMatch[2], currentShift, namedCoords);
        const p2 = resolveTikzPoint(gridMatch[3], currentShift, namedCoords);
        const tpl = this.findTemplate('Grid');
        if (p1 && p2 && tpl) {
          const optsStyle = this.parseOptions(gridMatch[1] ?? '');
          const cx = (p1.x + p2.x) / 2;
          const cy = (p1.y + p2.y) / 2;
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Grid',
            x: this.toCanvasX(cx),
            y: this.toCanvasY(cy),
            width: Math.max(0.2, Number(Math.abs(p2.x - p1.x).toFixed(2))),
            height: Math.max(0.2, Number(Math.abs(p2.y - p1.y).toFixed(2))),
            label: '',
            rotation: 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? 0.4,
              gridStep: optsStyle.gridStep ?? 0.5
            },
            svgMarkup: tpl.svgMarkup,
            tikzCommand: tpl.tikzCommand
          });
          continue;
        }
      }

      // 3. Decorated springs / waves (coil, zigzag, snake)
      const morphMatch = stmt.match(
        /^\\draw\s*\[([^\]]*decoration\s*=\s*\{[^}]*\b(coil|zigzag|snake)\b[^}]*\}[^\]]*)\]\s*(\([^)]+\))\s*--\s*(\([^)]+\))(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/
      );
      if (morphMatch) {
        const start = resolveTikzPoint(morphMatch[3], currentShift, namedCoords);
        const end = resolveTikzPoint(morphMatch[4], currentShift, namedCoords);
        if (start && end) {
          const kind = morphMatch[2].toLowerCase();
          const nameMap: Record<string, string> = {
            coil: 'Spring (Coil)',
            zigzag: 'Spring (Zigzag)',
            snake: 'Wave'
          };
          const optsStyle = this.parseOptions(morphMatch[1]);
          const labelInfo = morphMatch[6]
            ? { label: morphMatch[6], opts: morphMatch[5] ?? '' }
            : undefined;
          parsedElements.push(
            this.makeWire(start.x, start.y, end.x, end.y, optsStyle, labelInfo, nameMap[kind])
          );
          continue;
        }
      }

      // 3.5. Curved wire with explicit bend angle: \draw[...] (x1,y1) to[bend left=30] (x2,y2)
      const bendMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*to\s*\[\s*bend\s+(left|right)\s*=\s*(\d+(?:\.\d+)?)\s*\]\s*(\([^)]+\))(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/i
      );
      if (bendMatch) {
        const start = resolveTikzPoint(bendMatch[2], currentShift, namedCoords);
        const end = resolveTikzPoint(bendMatch[5], currentShift, namedCoords);
        if (start && end) {
          const optsStyle = this.parseOptions(bendMatch[1] ?? '');
          const deg = parseFloat(bendMatch[4]);
          const bendAngle = bendMatch[3].toLowerCase() === 'right' ? -deg : deg;
          const wireName = optsStyle.arrowStyle ? 'Curved arrow' : 'Curved wire';
          const labelInfo = bendMatch[7]
            ? { label: bendMatch[7], opts: bendMatch[6] ?? '' }
            : undefined;
          const el = this.makeWire(start.x, start.y, end.x, end.y, optsStyle, labelInfo, wireName);
          el.style.bendAngle = bendAngle;
          parsedElements.push(el);
          continue;
        }
      }

      // 4. Circuit component matching (preserve chained multi-segment to[...] paths verbatim)
      if (stmt.startsWith('\\draw') && (stmt.match(/\bto\s*\[/g) ?? []).length > 1) {
        passthroughStatements.push(`${stmt};`);
        continue;
      }

      const circuitMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*to\s*\[([^\]]+)\]\s*(\([^)]+\))/
      );
      if (circuitMatch) {
        const toOpts = circuitMatch[3];
        const compTypeMatch = toOpts.match(/^\s*([A-Za-z][A-Za-z0-9]*)/);
        const compToken = compTypeMatch?.[1] ?? '';
        if (!KNOWN_CIRCUIT_TOKENS.has(compToken)) {
          passthroughStatements.push(`${stmt};`);
          continue;
        }
        const start = resolveTikzPoint(circuitMatch[2], currentShift, namedCoords);
        const end = resolveTikzPoint(circuitMatch[4], currentShift, namedCoords);
        if (start && end) {
          const templates = AssetsManager.getAllTemplates();
          const wireTemplate = templates.find(t => t.name === 'Wire');
          if (!wireTemplate) throw new Error("Core component 'Wire' not found");

          const isAmericanR = compToken === 'R' && /style\s*=\s*american/i.test(toOpts);
          const isAmmeter = compToken === 'rmeter' && /\bt\s*=\s*A\b/.test(toOpts);
          const isVoltmeter = compToken === 'rmeter' && /\bt\s*=\s*V\b/.test(toOpts);

          let template;
          if (isAmericanR) {
            template = templates.find(t => t.name === 'American Resistor') ?? wireTemplate;
          } else if (isAmmeter) {
            template = templates.find(t => t.name === 'Ammeter') ?? wireTemplate;
          } else if (isVoltmeter) {
            template = templates.find(t => t.name === 'Voltmeter') ?? wireTemplate;
          } else {
            template =
              templates.find(
                t =>
                  t.tikzCommand.includes(`to[${compToken},`) ||
                  t.tikzCommand.includes(`to[${compToken}]`)
              ) ?? wireTemplate;
          }

          const bracedLabelMatch = toOpts.match(/(?:^|,)\s*l\s*=\s*\{((?:[^{}]|\{[^{}]*\})*)\}/);
          const unbracedLabelMatch = !bracedLabelMatch
            ? toOpts.match(/(?:^|,)\s*l\s*=\s*([^,\]]+)/)
            : null;
          const rawLabel = (bracedLabelMatch?.[1] ?? unbracedLabelMatch?.[1] ?? '').trim();

          const optsStyle = this.parseOptions(circuitMatch[1] ?? '');
          parsedElements.push({
            id: this.createId(),
            type: 'wire',
            name: template.name,
            x: this.toCanvasX(start.x),
            y: this.toCanvasY(start.y),
            x2: this.toCanvasX(end.x),
            y2: this.toCanvasY(end.y),
            label: rawLabel,
            rotation: 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: template.svgMarkup,
            tikzCommand: template.tikzCommand
          });
        }
        continue;
      }

      // 4.5. Plot coordinates matching (keep emitting individual wire segments for test compat)
      const plotMatch = stmt.match(
        /^\\draw(?:\s*\[([^\]]*)\])?\s*plot(?:\s*\[[^\]]*\])?\s*coordinates\s*\{([^}]+)\}/
      );
      if (plotMatch) {
        const optsStyle = this.parseOptions(plotMatch[1] ?? '');
        const rawCoordsStr = plotMatch[2];
        const coordMatchesList = Array.from(rawCoordsStr.matchAll(/\([^)]+\)/g));
        const pts: { x: number; y: number }[] = [];
        for (const m of coordMatchesList) {
          const p = resolveTikzPoint(m[0], currentShift, namedCoords);
          if (p) pts.push(p);
        }
        for (let i = 0; i < pts.length - 1; i++) {
          parsedElements.push(
            this.makeWire(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, optsStyle)
          );
        }
        continue;
      }

      // 5. Rectangle matching (relative +(dx,dy) OR standard (x1,y1) rectangle (x2,y2))
      const rectMatch = stmt.match(
        /^\\(filldraw|fill|draw)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\(\s*([^,]+)\s*,\s*([^)]+)\s*\)\s*rectangle\s*\+\(\s*([^,]+)\s*,\s*([^)]+)\s*\)(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/
      );
      const stdRectMatch = !rectMatch
        ? stmt.match(
            /^\\(filldraw|fill|draw)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*rectangle\s*(\([^)]+\))(?:\s*node(?:\s*\[([^\]]*)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\})?/
          )
        : null;
      if (rectMatch) {
        const point = resolveTikzPoint(rectMatch[3], currentShift, namedCoords);
        const dx1 = evalTikzMath(rectMatch[4], 'cm');
        const dy1 = evalTikzMath(rectMatch[5], 'cm');
        const dx2 = evalTikzMath(rectMatch[6], 'cm');
        const dy2 = evalTikzMath(rectMatch[7], 'cm');
        const template = AssetsManager.getCoreComponents().find(t => t.name === 'Rectangle');
        if (point && template && dx1 !== null && dy1 !== null && dx2 !== null && dy2 !== null) {
          const optsStyle = this.parseOptions(rectMatch[2] ?? '');
          if (rectMatch[1] === 'fill') optsStyle.strokeNone = true;
          const nodeLabel = rectMatch[9] ?? '';
          const parsedLabel = nodeLabel ? this.formatLabelForParse(nodeLabel) : null;
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: optsStyle.cornerRadiusPt ? 'Rounded box' : 'Rectangle',
            x: this.toCanvasX(point.x + (dx1 + dx2) / 2),
            y: this.toCanvasY(point.y + (dy1 + dy2) / 2),
            width: Number(Math.abs(dx2 - dx1).toFixed(2)),
            height: Number(Math.abs(dy2 - dy1).toFixed(2)),
            label: parsedLabel?.label ?? '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              bold: parsedLabel?.bold ?? false,
              italic: parsedLabel?.italic ?? false,
              math: parsedLabel?.math ?? false,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              fillColor: optsStyle.fillColor,
              rawFillColor: optsStyle.rawFillColor,
              fillOpacity: optsStyle.fillOpacity,
              strokeNone: optsStyle.strokeNone,
              lineStyle: optsStyle.lineStyle,
              cornerRadiusPt: optsStyle.cornerRadiusPt,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: template.svgMarkup,
            tikzCommand: template.tikzCommand
          });
        }
        continue;
      }
      if (stdRectMatch) {
        const p1 = resolveTikzPoint(stdRectMatch[3], currentShift, namedCoords);
        const p2 = resolveTikzPoint(stdRectMatch[4], currentShift, namedCoords);
        const template = AssetsManager.getCoreComponents().find(t => t.name === 'Rectangle');
        if (p1 && p2 && template) {
          const optsStyle = this.parseOptions(stdRectMatch[2] ?? '');
          if (stdRectMatch[1] === 'fill') optsStyle.strokeNone = true;
          const nodeLabel = stdRectMatch[6] ?? '';
          const parsedLabel = nodeLabel ? this.formatLabelForParse(nodeLabel) : null;
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: optsStyle.cornerRadiusPt ? 'Rounded box' : 'Rectangle',
            x: this.toCanvasX((p1.x + p2.x) / 2),
            y: this.toCanvasY((p1.y + p2.y) / 2),
            width: Math.max(0.1, Number(Math.abs(p2.x - p1.x).toFixed(2))),
            height: Math.max(0.1, Number(Math.abs(p2.y - p1.y).toFixed(2))),
            label: parsedLabel?.label ?? '',
            rotation: optsStyle.rotation ?? 0,
            style: {
              ...this.defaultStyle,
              bold: parsedLabel?.bold ?? false,
              italic: parsedLabel?.italic ?? false,
              math: parsedLabel?.math ?? false,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              fillColor: optsStyle.fillColor,
              rawFillColor: optsStyle.rawFillColor,
              fillOpacity: optsStyle.fillOpacity,
              strokeNone: optsStyle.strokeNone,
              lineStyle: optsStyle.lineStyle,
              cornerRadiusPt: optsStyle.cornerRadiusPt,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: template.svgMarkup,
            tikzCommand: template.tikzCommand
          });
          continue;
        }
      }

      // 5.5. Curly bracket matching
      if (stmt.includes('brace')) {
        const braceOptsMatch = stmt.match(/^\\draw\s*\[([^\]]*)\]/);
        const braceOpts = braceOptsMatch?.[1] ?? '';
        const isMirror = braceOpts.includes('mirror');
        const ampMatch = braceOpts.match(/amplitude\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm)?/i);
        let amplitude = 16;
        if (ampMatch) {
          let val = parseFloat(ampMatch[1]);
          const unit = ampMatch[2]?.toLowerCase();
          if (unit === 'cm') val *= PT_PER_CM;
          amplitude = Math.round(val * (80 / PT_PER_CM));
        }

        const pointMatchesList = Array.from(stmt.matchAll(/\([^)]+\)/g));
        const pts: { x: number; y: number }[] = [];
        for (const m of pointMatchesList) {
          const p = resolveTikzPoint(m[0], currentShift, namedCoords);
          if (p) pts.push(p);
        }

        if (pts.length >= 2) {
          const nodeLabelMatch = stmt.match(/node\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/);
          const rawLabel = nodeLabelMatch ? nodeLabelMatch[1] : '';
          const nodeOpts = stmt.match(/node\s*\[([^\]]*)\]/)?.[1] ?? '';
          const optsStyle = this.parseOptions(`${braceOpts}, ${nodeOpts}`);
          const parsedLabel = this.formatLabelForParse(rawLabel);

          let bracketDirection: 'right' | 'left' = isMirror ? 'left' : 'right';
          if (nodeOpts.includes('left')) bracketDirection = 'left';
          else if (nodeOpts.includes('right')) bracketDirection = 'right';

          const name = bracketDirection === 'left' ? 'Left bracket' : 'Right bracket';
          const defaultTemplate = AssetsManager.getCoreComponents().find(
            t => t.name === 'Right bracket'
          );
          const template =
            AssetsManager.getCoreComponents().find(t => t.name === name) ?? defaultTemplate;

          parsedElements.push({
            id: this.createId(),
            type: 'wire',
            name,
            x: this.toCanvasX(pts[0].x),
            y: this.toCanvasY(pts[0].y),
            x2: this.toCanvasX(pts[1].x),
            y2: this.toCanvasY(pts[1].y),
            label: parsedLabel.label,
            rotation: 0,
            style: {
              ...this.defaultStyle,
              bold: parsedLabel.bold,
              italic: parsedLabel.italic,
              math: parsedLabel.math,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? 1.5,
              fontSize: optsStyle.fontSize ?? this.defaultStyle.fontSize,
              bracketDirection,
              bracketAmplitude: amplitude
            },
            svgMarkup: template?.svgMarkup ?? '',
            tikzCommand: template?.tikzCommand ?? ''
          });
          continue;
        }
      }

      // 6. Generic \draw / \fill / \filldraw paths (supports math exprs, inline node labels, polylines, polygons)
      const genericMatch = stmt.match(/^\\(draw|filldraw|fill)(?:\s*\[([^\]]*)\])?\s*([\s\S]+)$/);
      if (genericMatch) {
        const drawCmd = genericMatch[1];
        const optsStr = genericMatch[2] ?? '';
        const bodyStr = genericMatch[3];

        // Preserve curves, arcs, ellipses, and custom path operations verbatim
        if (/\b(controls|arc|ellipse|parabola|sin|cos)\b|\bto\s*\[/.test(bodyStr)) {
          passthroughStatements.push(`${stmt};`);
          continue;
        }

        const parsedPath = this.parseGenericDrawPath(
          stmt,
          drawCmd,
          optsStr,
          bodyStr,
          currentShift,
          namedCoords
        );
        if (parsedPath) {
          parsedElements.push(parsedPath);
        } else {
          passthroughStatements.push(`${stmt};`);
        }
        continue;
      }

      // Preserve any unrecognized hand-written TikZ statement losslessly.
      if (
        !stmt.startsWith('\\tikzset') &&
        !stmt.startsWith('\\definecolor') &&
        !stmt.startsWith('\\newcommand') &&
        !stmt.startsWith('\\pgfplotsset')
      ) {
        passthroughStatements.push(`${stmt};`);
      }
    }

    return {
      elements: parsedElements,
      pictureOptions,
      preambleLines: preambleLines.length > 0 ? preambleLines : undefined,
      passthroughStatements: passthroughStatements.length > 0 ? passthroughStatements : undefined
    };
  }

  private getFontCommand(fontSize: number): string {
    if (fontSize <= 6) return '\\tiny';
    if (fontSize <= 8) return '\\scriptsize';
    if (fontSize <= 9) return '\\footnotesize';
    if (fontSize <= 10) return '\\small';
    if (fontSize <= 12) return '\\normalsize';
    if (fontSize <= 14) return '\\large';
    if (fontSize <= 18) return '\\Large';
    if (fontSize <= 20) return '\\LARGE';
    if (fontSize <= 24) return '\\huge';
    return '\\Huge';
  }

  private formatLabelForGenerate(elem: EditorElement): string {
    let formattedLabel = elem.label || '';
    if (!formattedLabel) return '';
    if (elem.style.bold && !formattedLabel.includes('\\textbf{')) {
      formattedLabel = `\\textbf{${formattedLabel}}`;
    }
    if (elem.style.italic && !formattedLabel.includes('\\textit{')) {
      formattedLabel = `\\textit{${formattedLabel}}`;
    }
    if (!formattedLabel.includes('$') && /\\[a-zA-Z]+|[_^]/.test(formattedLabel)) {
      formattedLabel = `$${formattedLabel}$`;
    }
    return formattedLabel;
  }

  private formatArrowOption(elem: EditorElement): string | null {
    const end = elem.style.arrowEnd;
    const head = elem.style.arrowHead;
    const headToken =
      head === 'triangle'
        ? '{Triangle}'
        : head === 'latex'
          ? 'latex'
          : head === 'stealth'
            ? 'stealth'
            : null;

    if (!end || end === 'none') {
      if (elem.name === 'Dimension') return '|<->|';
      if (elem.name === 'Double arrow')
        return `${headToken ?? 'stealth'}-${headToken ?? 'stealth'}`;
      if (elem.name === 'Arrow' || elem.name === 'Curved arrow' || elem.style.arrowStyle) {
        return `-${headToken ?? 'stealth'}`;
      }
      return null;
    }
    if (end === 'measure') return '|<->|';
    if (end === 'bar-end') return headToken ? `|-${headToken}` : '|->';
    if (end === 'both') return headToken ? `${headToken}-${headToken}` : '<->';
    if (end === 'start') return headToken ? `${headToken}-` : '<-';
    return headToken ? `-${headToken}` : '->';
  }

  private buildStyleOptions(elem: EditorElement, includeArrow = false): string[] {
    const opts: string[] = [];

    if (elem.style.lineStyle === 'crossed') {
      opts.push('decorate, decoration={crosses, segment length=6pt}');
      if (elem.style.thickness && elem.style.thickness !== 1.0 && elem.style.thickness !== 1.5) {
        opts.push(`line width=${elem.style.thickness}pt`);
      } else {
        opts.push('thick');
      }
    } else {
      if (elem.style.thickness && elem.style.thickness !== 1.0) {
        opts.push(`line width=${elem.style.thickness}pt`);
      }
      if (elem.style.lineStyle === 'dotted') opts.push('dotted');
      else if (elem.style.lineStyle === 'dashed') opts.push('dashed');
      else if (elem.style.lineStyle === 'dashdotted') opts.push('dashdotted');
      else if (elem.style.lineStyle === 'double') opts.push('double, double distance=1.5pt');
    }

    if (includeArrow) {
      const arrowOpt = this.formatArrowOption(elem);
      if (arrowOpt) opts.push(arrowOpt);
    }

    if (elem.style.rawColor) {
      const raw = elem.style.rawColor;
      opts.push(raw.includes(',') || raw.includes(' ') ? `color={${raw}}` : `color=${raw}`);
    } else if (elem.style.color) {
      const tuple = parseColorToRgbTuple(elem.style.color);
      opts.push(
        tuple
          ? `color={rgb,255:red,${tuple[0]};green,${tuple[1]};blue,${tuple[2]}}`
          : `color=${elem.style.color}`
      );
    }

    if (elem.style.rawFillColor && elem.style.rawFillColor !== 'none') {
      const raw = elem.style.rawFillColor;
      opts.push(raw.includes(',') || raw.includes(' ') ? `fill={${raw}}` : `fill=${raw}`);
    } else if (elem.style.fillColor) {
      const tuple = parseColorToRgbTuple(elem.style.fillColor);
      opts.push(
        tuple
          ? `fill={rgb,255:red,${tuple[0]};green,${tuple[1]};blue,${tuple[2]}}`
          : `fill=${elem.style.fillColor}`
      );
    }

    if (elem.style.fillOpacity !== undefined && elem.style.fillOpacity < 1) {
      opts.push(`fill opacity=${elem.style.fillOpacity}`);
    }

    if (elem.style.cornerRadiusPt && elem.style.cornerRadiusPt > 0) {
      opts.push(`rounded corners=${elem.style.cornerRadiusPt}pt`);
    }

    if (elem.style.nodeBoxed && elem.type === 'text') {
      opts.push('draw');
    }

    if (
      elem.rotation &&
      elem.type !== 'wire' &&
      elem.type !== 'polyline' &&
      elem.name !== 'Arc' &&
      elem.name !== 'Angle'
    ) {
      opts.push(`rotate=${elem.rotation}`);
    }

    return opts;
  }

  private buildNodeSuffix(elem: EditorElement, formattedLabel: string, onPath = false): string {
    if (!formattedLabel) return '';
    const nodeOpts: string[] = [];
    if (onPath) {
      const ratio = elem.style.labelPosRatio;
      if (ratio === undefined || Math.abs(ratio - 0.5) < 0.01) {
        nodeOpts.push('midway');
      } else if (ratio === 0) {
        nodeOpts.push('at start');
      } else if (ratio === 1) {
        nodeOpts.push('at end');
      } else {
        nodeOpts.push(`pos=${ratio.toFixed(2)}`);
      }
    }
    const pos = elem.style.labelPosition;
    if (pos && pos !== 'center') {
      const off = elem.style.labelOffsetPt;
      nodeOpts.push(off !== undefined && off > 0 ? `${pos}=${off}pt` : pos);
    }
    if (elem.style.fontSize && elem.style.fontSize !== 12) {
      nodeOpts.push(`font=${this.getFontCommand(elem.style.fontSize)}`);
    }
    const optsPart = nodeOpts.length > 0 ? `[${nodeOpts.join(', ')}]` : '';
    return ` node${optsPart} {${formattedLabel}}`;
  }

  public generate(
    elements: EditorElement[],
    pictureOptions: string,
    passthroughStatements?: string[],
    preambleLines?: string[]
  ): string {
    const neededPackages = new Set<string>();
    const neededLibraries = new Set<string>();

    elements.forEach(elem => {
      if (
        elem.name === 'Arrow' ||
        elem.name === 'Double arrow' ||
        elem.name === 'Dimension' ||
        elem.name === 'Curved arrow' ||
        elem.name === 'Coordinate axes' ||
        elem.style.arrowStyle ||
        (elem.style.arrowEnd && elem.style.arrowEnd !== 'none') ||
        elem.tikzCommand?.includes('stealth') ||
        elem.tikzCommand?.includes('Triangle')
      ) {
        neededLibraries.add('arrows.meta');
      }
      if (
        elem.style.lineStyle === 'crossed' ||
        elem.name === 'Spring (Coil)' ||
        elem.name === 'Spring (Zigzag)' ||
        elem.name === 'Wave' ||
        elem.tikzCommand?.includes('crosses') ||
        elem.tikzCommand?.includes('decorations.pathmorphing')
      ) {
        neededLibraries.add('decorations.pathmorphing');
        if (elem.style.lineStyle === 'crossed' || elem.tikzCommand?.includes('crosses')) {
          neededLibraries.add('decorations.shapes');
        }
      }
      if (
        elem.name === 'Right bracket' ||
        elem.name === 'Left bracket' ||
        elem.tikzCommand?.includes('brace') ||
        elem.tikzCommand?.includes('decorations.pathreplacing')
      ) {
        neededLibraries.add('decorations.pathreplacing');
      }

      const regPkg = AssetsManager.getRegistry().find(p =>
        p.components.some(comp => comp.name === elem.name)
      );
      if (regPkg) {
        if (regPkg.name === 'circuitikz') neededPackages.add('circuitikz');
        else if (regPkg.name === 'tikz-logic') neededLibraries.add('circuits.logic.US');
        else if (regPkg.name === 'tikz-flowchart') {
          neededLibraries.add('shapes.geometric');
          if (elem.name === 'Cloud') neededLibraries.add('shapes.symbols');
        } else if (regPkg.name === 'tikz-automata') {
          neededLibraries.add('automata');
        }
      }
    });

    let preamble = '';
    neededPackages.forEach(pkg => {
      preamble += `\\usepackage{${pkg}}\n`;
    });
    neededLibraries.forEach(lib => {
      preamble += `\\usetikzlibrary{${lib}}\n`;
    });
    if (preambleLines && preambleLines.length > 0) {
      preamble += `${preambleLines.join('\n')}\n`;
    }
    if (preamble) preamble += '\n';

    let output = `${preamble}\\begin{tikzpicture}${pictureOptions}\n\n`;

    elements.forEach(elem => {
      const xVal = this.fromCanvasX(elem.x).toFixed(2);
      const yVal = this.fromCanvasY(elem.y).toFixed(2);
      const x2Val = elem.x2 !== undefined ? this.fromCanvasX(elem.x2).toFixed(2) : xVal;
      const y2Val = elem.y2 !== undefined ? this.fromCanvasY(elem.y2).toFixed(2) : yVal;
      const formattedLabel = this.formatLabelForGenerate(elem);

      // Polyline / Polygon
      if (elem.type === 'polyline' && elem.points && elem.points.length >= 2) {
        const head = elem.style.strokeNone
          ? elem.style.fillColor
            ? '\\fill'
            : '\\draw'
          : '\\draw';
        const opts = this.buildStyleOptions(elem, !elem.closed);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const coordsStr = elem.points
          .map(p => `(${this.fromCanvasX(p.x).toFixed(2)}, ${this.fromCanvasY(p.y).toFixed(2)})`)
          .join(' -- ');
        const cycleStr = elem.closed ? ' -- cycle' : '';
        const labelSuffix = this.buildNodeSuffix(elem, formattedLabel, !elem.closed);
        output += `  ${head}${optsStr} ${coordsStr}${cycleStr}${labelSuffix};\n`;
        return;
      }

      // Curved wire / Curved arrow
      if (elem.name === 'Curved wire' || elem.name === 'Curved arrow') {
        const opts = this.buildStyleOptions(elem, true);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const bend = elem.style.bendAngle ?? 30;
        const bendStr =
          bend >= 0 ? `bend left=${Math.round(bend)}` : `bend right=${Math.round(Math.abs(bend))}`;
        const labelSuffix = this.buildNodeSuffix(elem, formattedLabel, true);
        output += `  \\draw${optsStr} (${xVal}, ${yVal}) to[${bendStr}] (${x2Val}, ${y2Val})${labelSuffix};\n`;
        return;
      }

      // Orthogonal wire
      if (elem.name === 'Orthogonal wire') {
        const opts = this.buildStyleOptions(elem, true);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const op = elem.style.orthogonalDir === 'hv' ? '-|' : '|-';
        const labelSuffix = this.buildNodeSuffix(elem, formattedLabel, true);
        output += `  \\draw${optsStr} (${xVal}, ${yVal}) ${op} (${x2Val}, ${y2Val})${labelSuffix};\n`;
        return;
      }

      // Resizable Rectangle / Rounded box / Mass block
      if (elem.name === 'Rectangle' || elem.name === 'Rounded box' || elem.name === 'Mass block') {
        const w = elem.width ?? 0.8;
        const h = elem.height ?? (elem.name === 'Mass block' ? 0.6 : 0.8);
        const cx = this.fromCanvasX(elem.x);
        const cy = this.fromCanvasY(elem.y);
        const x1 = (cx - w / 2).toFixed(2);
        const y1 = (cy - h / 2).toFixed(2);
        const x2 = (cx + w / 2).toFixed(2);
        const y2 = (cy + h / 2).toFixed(2);
        const head = elem.style.strokeNone ? '\\fill' : '\\draw';
        const opts = this.buildStyleOptions(elem, false);
        if (elem.name === 'Mass block' && !elem.style.fillColor && !elem.style.rawFillColor) {
          opts.push('fill=white');
        }
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const labelPart = formattedLabel ? ` node[midway] {${formattedLabel}}` : '';
        output += `  ${head}${optsStr} (${x1}, ${y1}) rectangle (${x2}, ${y2})${labelPart};\n`;
        return;
      }

      // Resizable Diamond
      if (elem.name === 'Diamond') {
        const hw = (elem.width ?? 1.0) / 2;
        const hh = (elem.height ?? 0.8) / 2;
        const cx = this.fromCanvasX(elem.x);
        const cy = this.fromCanvasY(elem.y);
        const head = elem.style.strokeNone ? '\\fill' : '\\draw';
        const opts = this.buildStyleOptions(elem, false);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const labelPart = formattedLabel ? ` node[midway] {${formattedLabel}}` : '';
        output += `  ${head}${optsStr} (${cx.toFixed(2)}, ${(cy + hh).toFixed(2)}) -- (${(cx + hw).toFixed(2)}, ${cy.toFixed(2)}) -- (${cx.toFixed(2)}, ${(cy - hh).toFixed(2)}) -- (${(cx - hw).toFixed(2)}, ${cy.toFixed(2)}) -- cycle${labelPart};\n`;
        return;
      }

      // Ellipse
      if (elem.name === 'Ellipse') {
        const rx = ((elem.width ?? 1.2) / 2).toFixed(2);
        const ry = ((elem.height ?? 0.7) / 2).toFixed(2);
        const head = elem.style.strokeNone ? '\\fill' : '\\draw';
        const opts = this.buildStyleOptions(elem, false);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const labelPart = formattedLabel ? ` node[midway] {${formattedLabel}}` : '';
        output += `  ${head}${optsStr} (${xVal}, ${yVal}) ellipse (${rx} and ${ry})${labelPart};\n`;
        return;
      }

      // Arc / Angle (inline node label keeps label attached on round-trip)
      if (elem.name === 'Arc' || elem.name === 'Angle') {
        const rCm = ((elem.radius ?? 17) / PT_PER_CM).toFixed(2);
        const sA = elem.startAngle ?? 0;
        const eA = elem.endAngle ?? (elem.name === 'Angle' ? 45 : 90);
        const opts = this.buildStyleOptions(elem, true);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '';
        const labelPart = formattedLabel ? this.buildNodeSuffix(elem, formattedLabel, true) : '';
        output += `  \\draw${optsStr} (${xVal}, ${yVal}) ++(${sA}:${rCm}) arc (${sA}:${eA}:${rCm})${labelPart};\n`;
        return;
      }

      // Pulley (wheel + axle dot)
      if (elem.name === 'Pulley') {
        const opts = this.buildStyleOptions(elem, false);
        const optsStr = opts.length > 0 ? `[${opts.join(', ')}]` : '[thick]';
        output += `  \\draw${optsStr} (${xVal}, ${yVal}) circle (0.35);\n`;
        output += `  \\fill (${xVal}, ${yVal}) circle (0.05);\n`;
        return;
      }

      // Pivot support (triangle + pin + ground line)
      if (elem.name === 'Pivot support') {
        const cx = this.fromCanvasX(elem.x);
        const cy = this.fromCanvasY(elem.y);
        output += `  \\draw[thick] (${cx.toFixed(2)}, ${cy.toFixed(2)}) -- (${(cx - 0.3).toFixed(2)}, ${(cy - 0.4).toFixed(2)}) -- (${(cx + 0.3).toFixed(2)}, ${(cy - 0.4).toFixed(2)}) -- cycle;\n`;
        output += `  \\fill (${cx.toFixed(2)}, ${cy.toFixed(2)}) circle (0.05);\n`;
        output += `  \\draw[thick] (${(cx - 0.42).toFixed(2)}, ${(cy - 0.4).toFixed(2)}) -- (${(cx + 0.42).toFixed(2)}, ${(cy - 0.4).toFixed(2)});\n`;
        return;
      }

      // Roller support (triangle + 2 rollers + ground line)
      if (elem.name === 'Roller support') {
        const cx = this.fromCanvasX(elem.x);
        const cy = this.fromCanvasY(elem.y);
        output += `  \\draw[thick] (${cx.toFixed(2)}, ${cy.toFixed(2)}) -- (${(cx - 0.3).toFixed(2)}, ${(cy - 0.35).toFixed(2)}) -- (${(cx + 0.3).toFixed(2)}, ${(cy - 0.35).toFixed(2)}) -- cycle;\n`;
        output += `  \\draw (${(cx - 0.16).toFixed(2)}, ${(cy - 0.42).toFixed(2)}) circle (0.06);\n`;
        output += `  \\draw (${(cx + 0.16).toFixed(2)}, ${(cy - 0.42).toFixed(2)}) circle (0.06);\n`;
        output += `  \\draw[thick] (${(cx - 0.42).toFixed(2)}, ${(cy - 0.49).toFixed(2)}) -- (${(cx + 0.42).toFixed(2)}, ${(cy - 0.49).toFixed(2)});\n`;
        return;
      }

      // Grid
      if (elem.name === 'Grid') {
        const w = elem.width ?? 3;
        const h = elem.height ?? 2;
        const cx = this.fromCanvasX(elem.x);
        const cy = this.fromCanvasY(elem.y);
        const step = elem.style.gridStep ?? 0.5;
        const opts = [`step=${step}`, ...this.buildStyleOptions(elem, false)];
        output += `  \\draw[${opts.join(', ')}] (${(cx - w / 2).toFixed(2)}, ${(cy - h / 2).toFixed(2)}) grid (${(cx + w / 2).toFixed(2)}, ${(cy + h / 2).toFixed(2)});\n`;
        return;
      }

      // Wall / support (ceiling hatch beam)
      if (elem.name === 'Wall / support') {
        const x1 = this.fromCanvasX(elem.x);
        const y1 = this.fromCanvasY(elem.y);
        const x2 = this.fromCanvasX(elem.x2 ?? elem.x);
        const y2 = this.fromCanvasY(elem.y2 ?? elem.y);
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        output += `  \\draw[thick] (${xVal}, ${yVal}) -- (${x2Val}, ${y2Val});\n`;
        if (len > 0.1) {
          const ux = dx / len;
          const uy = dy / len;
          const sign = elem.style.flipHatch ? -1 : 1;
          const nx = -uy * sign;
          const ny = ux * sign;
          const step = 0.2;
          for (let d = 0.1; d < len - 0.05; d += step) {
            const sx = x1 + ux * d;
            const sy = y1 + uy * d;
            const ex = sx + ux * 0.12 + nx * 0.16;
            const ey = sy + uy * 0.12 + ny * 0.16;
            output += `  \\draw[thin] (${sx.toFixed(2)}, ${sy.toFixed(2)}) -- (${ex.toFixed(2)}, ${ey.toFixed(2)});\n`;
          }
        }
        return;
      }

      // Damper
      if (elem.name === 'Damper') {
        const x1 = this.fromCanvasX(elem.x);
        const y1 = this.fromCanvasY(elem.y);
        const x2 = this.fromCanvasX(elem.x2 ?? elem.x);
        const y2 = this.fromCanvasY(elem.y2 ?? elem.y);
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len > 0.1) {
          const ux = dx / len;
          const uy = dy / len;
          const nx = -uy;
          const ny = ux;
          const m = len / 2;
          const pt = (s: number, t: number) =>
            `(${(x1 + ux * s + nx * t).toFixed(2)}, ${(y1 + uy * s + ny * t).toFixed(2)})`;
          output += `  \\draw[thick] ${pt(0, 0)} -- ${pt(m - 0.12, 0)} ${pt(m - 0.12, -0.15)} -- ${pt(m - 0.12, 0.15)};\n`;
          output += `  \\draw[thick] ${pt(m + 0.12, -0.18)} -- ${pt(m - 0.22, -0.18)} -- ${pt(m - 0.22, 0.18)} -- ${pt(m + 0.12, 0.18)} ${pt(m + 0.12, 0)} -- ${pt(len, 0)};\n`;
          if (formattedLabel) {
            output += `  \\node[above=0.2cm] at ${pt(m, 0.1)} {${formattedLabel}};\n`;
          }
        }
        return;
      }

      let cmd = elem.tikzCommand;
      if (!cmd) return;

      if (elem.name === 'Right bracket' || elem.name === 'Left bracket') {
        const isLeft = elem.style.bracketDirection === 'left' || elem.name === 'Left bracket';
        const mirrorStr = isLeft ? ', mirror' : '';
        const amp = elem.style.bracketAmplitude
          ? Math.max(2, Math.round(elem.style.bracketAmplitude * (PT_PER_CM / 80)))
          : 6;
        let braceCmd = `\\draw[decorate, decoration={brace${mirrorStr}, amplitude=${amp}pt}] ({x}, {y}) -- ({x2}, {y2})`;
        if (elem.label) {
          const side = isLeft ? 'left' : 'right';
          braceCmd += ` node[midway, ${side}=${amp + 2}pt, font={fontSize}] {{label}}`;
        }
        cmd = `${braceCmd};`;
      }

      if (elem.radius !== undefined) {
        cmd = cmd.replace(/circle\s*\([^)]*\)/g, `circle (${elem.radius}pt)`);
      }

      // Apply strokeNone override on circles / shapes
      if (elem.style.strokeNone && cmd.startsWith('\\draw')) {
        cmd = cmd.replace(/^\\draw/, '\\fill');
      }

      // Handle style options insertion into TikZ command
      const includeArrow =
        elem.type === 'wire' &&
        (elem.name === 'Wire' ||
          elem.name === 'Arrow' ||
          elem.name === 'Double arrow' ||
          elem.name === 'Dimension');
      const opts = this.buildStyleOptions(elem, includeArrow);

      if (opts.length > 0) {
        const hasColor = opts.some(o => o.startsWith('color='));
        const hasFill = opts.some(o => o.startsWith('fill='));
        const hasLineWidth = opts.some(o => o.startsWith('line width='));
        const hasLineStyle = opts.some(
          o =>
            o === 'dotted' ||
            o === 'dashed' ||
            o === 'dashdotted' ||
            o.startsWith('double') ||
            o.includes('crosses')
        );
        const hasArrow = includeArrow && Boolean(this.formatArrowOption(elem));
        const isCrossed = elem.style.lineStyle === 'crossed';

        cmd = cmd.replace(
          /(\\draw|\\fill|\\node)(\[[^\]]*\])?/,
          (_match: string, head: string, brackets?: string): string => {
            if (!brackets) {
              return `${head}[${opts.join(', ')}]`;
            }
            let inner = brackets.slice(1, -1);
            if (hasColor) {
              inner = inner
                .replace(/(?:color|draw)=(?:\{[^}]*\}|[^,\]]+)/g, '')
                .replace(/,,+/g, ',');
            }
            if (hasFill) {
              inner = inner.replace(/fill=(?:\{[^}]*\}|[^,\]]+)/g, '').replace(/,,+/g, ',');
            }
            if (hasLineWidth || isCrossed) {
              inner = inner.replace(/line width=[^,\]]+/g, '').replace(/,,+/g, ',');
            }
            if (hasLineStyle) {
              inner = inner
                .replace(/\b(dotted|dashed|dashdotted|solid|thick|double)\b/g, '')
                .replace(/double distance=[^,\]]+/g, '')
                .replace(/,,+/g, ',');
              // Only strip crosses decoration; preserve coil, zigzag, snake, and brace decorations!
              if (isCrossed || /decoration\s*=\s*\{[^}]*\bcrosses\b/i.test(inner)) {
                inner = inner
                  .replace(/decoration\s*=\s*\{[^}]*\bcrosses\b[^}]*\}/gi, '')
                  .replace(/\bdecorate\b/g, '')
                  .replace(/,,+/g, ',');
              }
            }
            if (hasArrow) {
              inner = inner
                .replace(/\|<->\||<->|\|->|<-|->|-stealth|stealth-stealth|-latex|latex-latex/gi, '')
                .replace(/,,+/g, ',');
            }
            const cleanedInner = inner
              .split(',')
              .map((s: string) => s.trim())
              .filter(Boolean)
              .join(', ');
            const finalOpts = cleanedInner
              ? `${opts.join(', ')}, ${cleanedInner}`
              : opts.join(', ');
            return `${head}[${finalOpts}]`;
          }
        );
      }

      // Append label suffix on basic wires, springs, waves, and circles if not already in template
      const isWireNeedingLabel =
        (elem.name === 'Wire' ||
          elem.name === 'Arrow' ||
          elem.name === 'Double arrow' ||
          elem.name === 'Dimension' ||
          elem.name === 'Spring (Coil)' ||
          elem.name === 'Spring (Zigzag)' ||
          elem.name === 'Wave') &&
        formattedLabel &&
        !cmd.includes('{label}');
      const isCircleNeedingLabel =
        (elem.name === 'Circle' ||
          elem.name === 'Filled Circle' ||
          elem.name === 'Open node' ||
          elem.name === 'Filled node') &&
        formattedLabel &&
        !cmd.includes('{label}');

      if (isWireNeedingLabel) {
        cmd = cmd.replace(/;\s*$/, `${this.buildNodeSuffix(elem, formattedLabel, true)};`);
      } else if (isCircleNeedingLabel) {
        cmd = cmd.replace(/;\s*$/, `${this.buildNodeSuffix(elem, formattedLabel, false)};`);
      }

      // Insert labelPosition on text nodes
      if (
        elem.type === 'text' &&
        elem.style.labelPosition &&
        elem.style.labelPosition !== 'center'
      ) {
        const off = elem.style.labelOffsetPt;
        const posOpt =
          off !== undefined && off > 0
            ? `${elem.style.labelPosition}=${off}pt`
            : elem.style.labelPosition;
        cmd = cmd.replace(/\\node\[/, `\\node[${posOpt}, `);
      }

      const fontCommand = this.getFontCommand(elem.style.fontSize);

      cmd = cmd.replace(/{x}/g, xVal);
      cmd = cmd.replace(/{y}/g, yVal);
      if (!formattedLabel) {
        cmd = cmd.replace(/,\s*l\s*=\s*\{\{label\}\}/g, '').replace(/,\s*l\s*=\s*\{label\}/g, '');
      }
      cmd = cmd.replace(/{label}/g, formattedLabel);
      cmd = cmd.replace(/{fontSize}/g, fontCommand);

      if (elem.x2 !== undefined && elem.y2 !== undefined) {
        cmd = cmd.replace(/{x2}/g, x2Val);
        cmd = cmd.replace(/{y2}/g, y2Val);
      }

      output += `  ${cmd}\n`;
    });

    if (passthroughStatements && passthroughStatements.length > 0) {
      output += '\n  % Preserved custom TikZ statements\n';
      for (const stmt of passthroughStatements) {
        output += `  ${stmt}\n`;
      }
    }

    output += '\\end{tikzpicture}';
    return output;
  }
}
