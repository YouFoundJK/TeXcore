import { type EditorElement, type EditorElementStyle } from '../types';
import { AssetsManager } from '../assets-manager';
import { stripLatexComments } from 'utils/parse';
import { normalizeHexColor, parseColorToRgbTuple } from 'utils/color';

export interface TikzParseResult {
  elements: EditorElement[];
  pictureOptions: string;
  preambleLines?: string[];
  passthroughStatements?: string[];
}

export class TikzCodec {
  constructor(
    private toCanvasX: (x: number) => number,
    private toCanvasY: (y: number) => number,
    private fromCanvasX: (x: number) => number,
    private fromCanvasY: (y: number) => number,
    private createId: () => string,
    private defaultStyle: EditorElementStyle
  ) {}

  private parseNumber(value: string) {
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
      const r = parseInt(rgb255Match[1]);
      const g = parseInt(rgb255Match[2]);
      const b = parseInt(rgb255Match[3]);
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

    const c1Hex = this.colorNameToHex(parts[0]) || '#000000';
    const pct = parseFloat(parts[1]);
    const weight = isNaN(pct) ? 1.0 : pct / 100;
    const c2Hex = parts[2] ? this.colorNameToHex(parts[2]) || '#ffffff' : '#ffffff';

    const rgb1 = this.parseHex(c1Hex) || { r: 0, g: 0, b: 0 };
    const rgb2 = this.parseHex(c2Hex) || { r: 255, g: 255, b: 255 };

    const r = Math.round(rgb1.r * weight + rgb2.r * (1 - weight));
    const g = Math.round(rgb1.g * weight + rgb2.g * (1 - weight));
    const b = Math.round(rgb1.b * weight + rgb2.b * (1 - weight));

    const hex = `#${[r, g, b].map(x => x.toString(16).padStart(2, '0')).join('')}`;
    return { hex, raw: trimmed };
  }

  private parseOptions(optsStr: string): {
    color?: string;
    rawColor?: string;
    thickness?: number;
    lineStyle?: 'solid' | 'dashed' | 'dotted' | 'crossed';
    arrowStyle?: boolean;
    fontSize?: number;
  } {
    if (!optsStr) return {};
    const res: ReturnType<typeof this.parseOptions> = {};

    const colorMatch = optsStr.match(/color\s*=\s*(?:\{([^}]+)\}|([a-zA-Z0-9!#_:-]+))/i);
    if (colorMatch) {
      const colorVal = colorMatch[1] ?? colorMatch[2];
      const parsedColor = this.parseTikzColor(colorVal);
      if (parsedColor) {
        res.color = parsedColor.hex;
        res.rawColor = parsedColor.raw;
      }
    } else {
      const tokens = optsStr.split(/[\s,]+/);
      for (const token of tokens) {
        const parsedColor = this.parseTikzColor(token);
        if (parsedColor) {
          res.color = parsedColor.hex;
          res.rawColor = parsedColor.raw;
          break;
        }
      }
    }

    const widthMatch = optsStr.match(/line\s*width\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm)?/i);
    if (widthMatch) {
      let val = parseFloat(widthMatch[1]);
      const unit = widthMatch[2]?.toLowerCase();
      if (unit === 'cm') val *= 28.45;
      else if (unit === 'mm') val *= 2.845;
      res.thickness = val;
    } else if (optsStr.includes('ultra thick')) res.thickness = 3.0;
    else if (optsStr.includes('very thick')) res.thickness = 2.0;
    else if (optsStr.includes('thick')) res.thickness = 1.5;
    else if (optsStr.includes('semithick')) res.thickness = 1.2;
    else if (optsStr.includes('very thin')) res.thickness = 0.4;
    else if (optsStr.includes('ultra thin')) res.thickness = 0.2;
    else if (optsStr.includes('thin')) res.thickness = 0.8;

    if (optsStr.includes('crosses') || optsStr.includes('decorations.pathmorphing')) {
      res.lineStyle = 'crossed';
    } else if (optsStr.includes('dotted')) {
      res.lineStyle = 'dotted';
    } else if (optsStr.includes('dashed')) {
      res.lineStyle = 'dashed';
    } else if (optsStr.includes('solid')) {
      res.lineStyle = 'solid';
    }

    if (
      optsStr.includes('->') ||
      optsStr.includes('-stealth') ||
      optsStr.includes('Triangle') ||
      optsStr.includes('-latex') ||
      optsStr.includes('->>')
    ) {
      res.arrowStyle = true;
    }

    const scaleMatch = optsStr.match(/scale\s*=\s*(\d+(?:\.\d+)?)/i);
    const fontsizeMatch =
      optsStr.match(/fontsize\s*=\s*\{?(\d+)/i) ?? optsStr.match(/\\fontsize\{(\d+)\}/i);
    if (scaleMatch) {
      res.fontSize = Math.round(12 * parseFloat(scaleMatch[1]));
    } else if (fontsizeMatch) {
      res.fontSize = parseInt(fontsizeMatch[1]);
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

    return res;
  }

  private parsePoint(
    value: string,
    shift: { x: number; y: number },
    namedCoords?: Map<string, { x: number; y: number }>
  ): { x: number; y: number } | null {
    const literalMatch = value.match(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/);
    if (literalMatch) {
      return {
        x: this.parseNumber(literalMatch[1]) + shift.x,
        y: this.parseNumber(literalMatch[2]) + shift.y
      };
    }
    const namedMatch = value.match(/\(\s*([A-Za-z0-9_]+)\s*\)/);
    if (namedMatch && namedCoords) {
      const coord = namedCoords.get(namedMatch[1]);
      if (coord) {
        return {
          x: coord.x + shift.x,
          y: coord.y + shift.y
        };
      }
    }
    return null;
  }

  private expandForeach(source: string): string {
    let prev = '';
    let curr = source;
    for (let iter = 0; iter < 10 && curr !== prev; iter++) {
      prev = curr;
      curr = curr.replace(
        /\\foreach\s*\\([a-zA-Z0-9_]+)\s*in\s*\{([^}]+)\}\s*([\s\S]*?;)/g,
        (_fullMatch: string, varName: string, valuesList: string, body: string): string => {
          const items: string[] = [];
          const rawItems = valuesList.split(',');
          for (const item of rawItems) {
            const trimmed = item.trim();
            const rangeMatch = trimmed.match(/^(-?\d+)\s*\.\.\.\s*(-?\d+)$/);
            if (rangeMatch) {
              const start = parseInt(rangeMatch[1]);
              const end = parseInt(rangeMatch[2]);
              const step = start <= end ? 1 : -1;
              for (let i = start; step > 0 ? i <= end : i >= end; i += step) {
                items.push(i.toString());
              }
            } else if (trimmed) {
              items.push(trimmed);
            }
          }
          const regex = new RegExp(`\\\\${varName}\\b`, 'g');
          return items.map(val => body.replace(regex, val)).join('\n');
        }
      );
    }
    return curr;
  }

  private stripComments(source: string): string {
    return stripLatexComments(source);
  }

  private makeWire(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    optsStyle?: ReturnType<typeof this.parseOptions>
  ): EditorElement {
    let name = 'Wire';
    if (optsStyle?.arrowStyle) {
      name = 'Arrow';
    }

    const wire =
      AssetsManager.getCoreComponents().find(t => t.name === name) ??
      AssetsManager.getCoreComponents().find(t => t.type === 'wire');
    if (!wire) {
      throw new Error(`Core component '${name}' not found`);
    }

    const lineStyle = optsStyle?.lineStyle;
    const style: EditorElementStyle = {
      ...this.defaultStyle,
      color: optsStyle?.color ?? this.defaultStyle.color,
      rawColor: optsStyle?.rawColor,
      thickness: optsStyle?.thickness ?? this.defaultStyle.thickness,
      lineStyle,
      arrowStyle: optsStyle?.arrowStyle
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
      label: '',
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
    label = '',
    radius?: number,
    optsStyle?: ReturnType<typeof this.parseOptions>
  ): EditorElement {
    const template = AssetsManager.getCoreComponents().find(t => t.name === name);
    if (!template) {
      throw new Error(`Core component '${name}' not found`);
    }

    const style: EditorElementStyle = {
      ...this.defaultStyle,
      color: optsStyle?.color ?? '',
      rawColor: optsStyle?.rawColor,
      thickness: optsStyle?.thickness ?? this.defaultStyle.thickness
    };

    return {
      id: this.createId(),
      type: 'component',
      name,
      x: this.toCanvasX(x),
      y: this.toCanvasY(y),
      label,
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

    let fontSize = optsStyle?.fontSize;
    const fontMacros: { [macro: string]: number } = {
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
        if (!fontSize) {
          fontSize = size;
        }
        label = label.replace(new RegExp(`\\${macro}\\b\\s*`, 'g'), '');
        break;
      }
    }

    let math = label.includes('$');
    if (!label.includes('$') && /\\[a-zA-Z]+|[_^]/.test(label)) {
      label = `$${label}$`;
      math = true;
    }

    const style: EditorElementStyle = {
      ...this.defaultStyle,
      math,
      bold,
      italic,
      color: optsStyle?.color ?? this.defaultStyle.color,
      rawColor: optsStyle?.rawColor,
      fontSize: fontSize ?? this.defaultStyle.fontSize
    };

    return {
      id: this.createId(),
      type: 'text',
      name: 'Text',
      x: this.toCanvasX(x),
      y: this.toCanvasY(y),
      label,
      rotation: 0,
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

  public parse(source: string): TikzParseResult {
    const parsedElements: EditorElement[] = [];
    const preambleLines: string[] = [];
    const passthroughStatements: string[] = [];
    const beginMatch = source.match(/\\begin\{tikzpicture\}(\[[^\]]*\])?/);
    const pictureOptions = beginMatch?.[1] ?? '';

    const rawNoComments = this.stripComments(source);
    // Preserve custom preamble declarations (\tikzset, \definecolor, \newcommand, \pgfplotsset)
    // and EXCLUDE them from bodyLines so they don't swallow following \draw statements during
    // semicolon-based splitting (since these macros do not end with `;`).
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

    const rawCleaned = this.expandForeach(bodyLines.join('\n'));
    const cleaned = rawCleaned
      .replace(/\\begin\{tikzpicture\}(\[[^\]]*\])?/g, '')
      .replace(/\\end\{tikzpicture\}/g, '')
      .replace(/\\usepackage(?:\s*\[[^\]]*\])?\s*\{[^}]+\}/g, '')
      .replace(/\\usetikzlibrary\s*\{[^}]+\}/g, '');
    const namedCoords = new Map<string, { x: number; y: number }>();

    // Pre-pass for named coordinates: \coordinate (A) at (x,y);
    const coordMatches = cleaned.matchAll(
      /\\coordinate(?:\s*\[[^\]]*\])?\s*\(\s*([A-Za-z0-9_]+)\s*\)\s*at\s*(\([^)]+\))\s*;/g
    );
    for (const match of coordMatches) {
      const pt = this.parsePoint(match[2], { x: 0, y: 0 });
      if (pt) {
        namedCoords.set(match[1], pt);
      }
    }

    // Node pre-pass for named nodes: \node (A) at (x,y) or \node at (x,y) (A)
    const nodeCoordMatches = cleaned.matchAll(
      /\\node(?:\s*\[[^\]]*\])?\s*(?:\(\s*([A-Za-z0-9_]+)\s*\)\s*)?at\s*(\([^)]+\))(?:\s*\(\s*([A-Za-z0-9_]+)\s*\))?/g
    );
    for (const match of nodeCoordMatches) {
      const name = match[1] || match[3];
      if (name) {
        const pt = this.parsePoint(match[2], { x: 0, y: 0 });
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

      const currentShift = shifts[shifts.length - 1];

      const scopeMatch = stmt.match(
        /\\begin\{scope\}\s*\[shift=\{\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)\}\]/
      );
      if (scopeMatch) {
        shifts.push({
          x: currentShift.x + this.parseNumber(scopeMatch[1]),
          y: currentShift.y + this.parseNumber(scopeMatch[2])
        });
        continue;
      }
      if (stmt.startsWith('\\end{scope}')) {
        if (shifts.length > 1) shifts.pop();
        continue;
      }

      // 0.5. Ground component: \draw (x, y) node[ground] {label};
      const groundMatch = stmt.match(
        /\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*node\s*\[\s*ground[^\]]*\]\s*\{([^}]*)\}/
      );
      if (groundMatch) {
        const point = this.parsePoint(groundMatch[2], currentShift, namedCoords);
        const groundTpl = AssetsManager.getRegistry()
          .flatMap(p => p.components)
          .find(c => c.name === 'Ground');
        if (point && groundTpl) {
          const optsStyle = this.parseOptions(groundMatch[1] ?? '');
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: groundTpl.name,
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            label: groundMatch[3] ?? '',
            rotation: 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: groundTpl.svgMarkup,
            tikzCommand: groundTpl.tikzCommand
          });
          continue;
        }
      }

      // 0.6. Logic gates & Flowchart node shapes (must run BEFORE generic makeText \node rule!)
      const shapedNodeMatch = stmt.match(
        /\\node(?:\s*\[([^\]]*)\])?(?:\s*\(([A-Za-z0-9_]+)\))?\s*at\s*(\([^)]+\))\s*(?:(?:\(([A-Za-z0-9_]+)\))?\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/
      );
      if (shapedNodeMatch) {
        const nodeOpts = shapedNodeMatch[1] ?? '';
        const shapeNameMap: [RegExp, string][] = [
          [/\band gate US\b/, 'AND Gate'],
          [/\bor gate US\b/, 'OR Gate'],
          [/\bnot gate US\b/, 'NOT Gate'],
          [/\brounded corners\b/, 'Start/End'],
          [/\bdiamond\b/, 'Decision'],
          [/\btrapezium\b/, 'Input/Output'],
          [/\bminimum width\b.*\bminimum height\b/, 'Process']
        ];
        const matchedShape = shapeNameMap.find(([re]) => re.test(nodeOpts));
        if (matchedShape) {
          const point = this.parsePoint(shapedNodeMatch[3], currentShift, namedCoords);
          const tpl = AssetsManager.getRegistry()
            .flatMap(p => p.components)
            .find(c => c.name === matchedShape[1]);
          if (point && tpl) {
            const optsStyle = this.parseOptions(nodeOpts);
            parsedElements.push({
              id: this.createId(),
              type: 'component',
              name: tpl.name,
              x: this.toCanvasX(point.x),
              y: this.toCanvasY(point.y),
              label: shapedNodeMatch[5] ?? '',
              rotation: 0,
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
      }

      // 0.7. Triangle component: \draw ... (x, y) +(0,0.4) -- +(-0.4,-0.3) -- +(0.4,-0.3) -- cycle
      const triMatch = stmt.match(
        /\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\(\s*0\s*,\s*0\.4\s*\)\s*--\s*\+\(\s*-0\.4\s*,\s*-0\.3\s*\)\s*--\s*\+\(\s*0\.4\s*,\s*-0\.3\s*\)\s*--\s*cycle/
      );
      if (triMatch) {
        const point = this.parsePoint(triMatch[2], currentShift, namedCoords);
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
            rotation: 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor,
              thickness: optsStyle.thickness ?? this.defaultStyle.thickness
            },
            svgMarkup: triTpl.svgMarkup,
            tikzCommand: triTpl.tikzCommand
          });
          continue;
        }
      }

      // 1. Node matching
      const nodeMatch = stmt.match(
        /\\node(?:\s*\[([^\]]*)\])?(?:\s*\(([A-Za-z0-9_]+)\))?\s*at\s*(\([^)]+\))\s*(?:(?:\(([A-Za-z0-9_]+)\))?\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/
      );
      if (nodeMatch) {
        const point = this.parsePoint(nodeMatch[3], currentShift, namedCoords);
        if (point) {
          const optsStyle = this.parseOptions(nodeMatch[1] ?? '');
          parsedElements.push(this.makeText(point.x, point.y, nodeMatch[5], optsStyle));
        }
        continue;
      }

      // 2. Circle matching
      const circleMatch = stmt.match(
        /\\(filldraw|fill|draw)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*circle\s*(?:\(\s*(\d+(?:\.\d+)?)\s*(pt|cm)?\s*\)|\[\s*radius\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm)?\s*\])(?:\s*node\[[^\]]*\]\s*\{(.*)\})?/
      );
      if (circleMatch) {
        const point = this.parsePoint(circleMatch[3], currentShift, namedCoords);
        if (point) {
          const rawRadius = circleMatch[4] ?? circleMatch[6];
          const unit = (circleMatch[5] ?? circleMatch[7])?.toLowerCase();
          let parsedRadius = rawRadius !== undefined ? parseFloat(rawRadius) : NaN;
          if (!isNaN(parsedRadius)) {
            if (unit === 'cm' || (unit === undefined && parsedRadius < 1.0)) {
              parsedRadius = parsedRadius * 28.45;
            }
            parsedRadius = Math.max(parsedRadius, 1.0);
          }
          const isFilled = circleMatch[1] === 'fill' || circleMatch[1] === 'filldraw';
          const isLarge = !isNaN(parsedRadius) && parsedRadius >= 6.0;
          let nodeName: 'Filled node' | 'Open node' | 'Circle' | 'Filled Circle';
          if (isFilled) {
            nodeName = isLarge ? 'Filled Circle' : 'Filled node';
          } else {
            nodeName = isLarge ? 'Circle' : 'Open node';
          }

          const optsStyle = this.parseOptions(circleMatch[2] ?? '');
          const nodeLabel = circleMatch[8] ?? '';
          parsedElements.push(
            this.makeNode(
              nodeName,
              point.x,
              point.y,
              nodeLabel,
              isNaN(parsedRadius) ? undefined : parsedRadius,
              optsStyle
            )
          );
        }
        continue;
      }

      // 3. Circuit component matching (preserve chained multi-segment to[...] paths verbatim)
      if (stmt.startsWith('\\draw') && (stmt.match(/\bto\s*\[/g) ?? []).length > 1) {
        passthroughStatements.push(`${stmt};`);
        continue;
      }

      const circuitMatch = stmt.match(
        /\\draw(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*to\s*\[([^\]]+)\]\s*(\([^)]+\))/
      );
      if (circuitMatch) {
        const toOpts = circuitMatch[3];
        const compTypeMatch = toOpts.match(/^\s*([A-Za-z][A-Za-z0-9]*)/);
        const compToken = compTypeMatch?.[1] ?? '';
        const knownCircuitTokens = new Set([
          'R',
          'C',
          'vC',
          'pC',
          'L',
          'battery2',
          'D',
          'vsourcesin'
        ]);
        if (!knownCircuitTokens.has(compToken)) {
          passthroughStatements.push(`${stmt};`);
          continue;
        }
        const start = this.parsePoint(circuitMatch[2], currentShift, namedCoords);
        const end = this.parsePoint(circuitMatch[4], currentShift, namedCoords);
        if (start && end) {
          const templates = [
            ...AssetsManager.getCoreComponents(),
            ...AssetsManager.getRegistry().flatMap(p => p.components)
          ];
          const wireTemplate = templates.find(t => t.name === 'Wire');
          if (!wireTemplate) {
            throw new Error("Core component 'Wire' not found");
          }
          const isAmericanR = compToken === 'R' && /style\s*=\s*american/i.test(toOpts);
          const template = isAmericanR
            ? (templates.find(t => t.name === 'American Resistor') ?? wireTemplate)
            : (templates.find(
                t =>
                  t.tikzCommand.includes(`to[${compToken},`) ||
                  t.tikzCommand.includes(`to[${compToken}]`)
              ) ?? wireTemplate);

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

      // 4. Plot coordinates matching
      const plotMatch = stmt.match(
        /\\draw(?:\s*\[([^\]]*)\])?\s*plot(?:\s*\[[^\]]*\])?\s*coordinates\s*\{([^}]+)\}/
      );
      if (plotMatch) {
        const optsStyle = this.parseOptions(plotMatch[1] ?? '');
        const rawCoordsStr = plotMatch[2];
        const coordMatchesList = Array.from(rawCoordsStr.matchAll(/\([^)]+\)/g));
        const pts: { x: number; y: number }[] = [];
        for (const m of coordMatchesList) {
          const p = this.parsePoint(m[0], currentShift, namedCoords);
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
        /\\(draw|fill)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*\+\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)\s*rectangle\s*\+\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/
      );
      const stdRectMatch = !rectMatch
        ? stmt.match(/\\(draw|fill)(?:\s*\[([^\]]*)\])?\s*(\([^)]+\))\s*rectangle\s*(\([^)]+\))/)
        : null;
      const activeRectMatch = rectMatch ?? stdRectMatch;
      if (activeRectMatch) {
        const rawPt = activeRectMatch[3];
        const rawOpts = activeRectMatch[2];
        const point = this.parsePoint(rawPt, currentShift, namedCoords);
        if (point) {
          const template = AssetsManager.getCoreComponents().find(t => t.name === 'Rectangle');
          if (!template) {
            throw new Error("Core component 'Rectangle' not found");
          }
          const optsStyle = this.parseOptions(rawOpts ?? '');
          if (stdRectMatch) {
            const p2 = this.parsePoint(stdRectMatch[4], currentShift, namedCoords);
            if (p2) {
              // Preserve exact hand-written rectangle geometry via passthrough to avoid distortion.
              passthroughStatements.push(`${stmt};`);
              continue;
            }
          }
          parsedElements.push({
            id: this.createId(),
            type: 'component',
            name: 'Rectangle',
            x: this.toCanvasX(point.x),
            y: this.toCanvasY(point.y),
            label: '',
            rotation: 0,
            style: {
              ...this.defaultStyle,
              color: optsStyle.color ?? this.defaultStyle.color,
              rawColor: optsStyle.rawColor
            },
            svgMarkup: template.svgMarkup,
            tikzCommand: template.tikzCommand
          });
        }
        continue;
      }

      // 5.5. Curly bracket matching
      if (stmt.includes('brace')) {
        const braceOptsMatch = stmt.match(/\\draw\s*\[([^\]]*)\]/);
        const braceOpts = braceOptsMatch?.[1] ?? '';
        const isMirror = braceOpts.includes('mirror');
        const ampMatch = braceOpts.match(/amplitude\s*=\s*(\d+(?:\.\d+)?)\s*(pt|cm|mm)?/i);
        let amplitude = 16;
        if (ampMatch) {
          let val = parseFloat(ampMatch[1]);
          const unit = ampMatch[2]?.toLowerCase();
          if (unit === 'cm') val *= 28.45;
          amplitude = Math.round(val * (80 / 28.452756));
        }

        const pointMatchesList = Array.from(stmt.matchAll(/\([^)]+\)/g));
        const pts: { x: number; y: number }[] = [];
        for (const m of pointMatchesList) {
          const p = this.parsePoint(m[0], currentShift, namedCoords);
          if (p) pts.push(p);
        }

        if (pts.length >= 2) {
          const nodeLabelMatch = stmt.match(/node\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/);
          const rawLabel = nodeLabelMatch ? nodeLabelMatch[1] : '';
          const nodeOpts = stmt.match(/node\s*\[([^\]]*)\]/)?.[1] ?? '';
          const optsStyle = this.parseOptions(`${braceOpts}, ${nodeOpts}`);

          let label = rawLabel.trim();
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
          let math = label.includes('$');
          if (!label.includes('$') && /\\[a-zA-Z]+|[_^]/.test(label)) {
            label = `$${label}$`;
            math = true;
          }

          let bracketDirection: 'right' | 'left' = isMirror ? 'left' : 'right';
          if (nodeOpts.includes('left')) {
            bracketDirection = 'left';
          } else if (nodeOpts.includes('right')) {
            bracketDirection = 'right';
          }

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
            label,
            rotation: 0,
            style: {
              ...this.defaultStyle,
              bold,
              italic,
              math,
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

      // 6. Generic \draw paths matching (multi-point lines / arrows)
      if (stmt.startsWith('\\draw')) {
        // Preserve curves, arcs, ellipses, and custom path operations verbatim so hand-written TikZ is never destroyed.
        if (/\b(controls|arc|ellipse|parabola|sin|cos|grid|cycle)\b|\bto\s*\[/.test(stmt)) {
          passthroughStatements.push(`${stmt};`);
          continue;
        }
        const drawOptsMatch = stmt.match(/^\\draw\s*\[([^\]]*)\]/);
        const optsStyle = this.parseOptions(drawOptsMatch?.[1] ?? '');

        const pointMatchesList = Array.from(stmt.matchAll(/\([^)]+\)/g));
        const pts: { x: number; y: number }[] = [];
        for (const m of pointMatchesList) {
          const p = this.parsePoint(m[0], currentShift, namedCoords);
          if (p) pts.push(p);
        }

        if (pts.length >= 2) {
          for (let index = 0; index < pts.length - 1; index++) {
            const startPt = pts[index];
            const endPt = pts[index + 1];
            parsedElements.push(this.makeWire(startPt.x, startPt.y, endPt.x, endPt.y, optsStyle));
          }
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
        elem.style.arrowStyle ||
        elem.tikzCommand?.includes('stealth') ||
        elem.tikzCommand?.includes('Triangle')
      ) {
        neededLibraries.add('arrows.meta');
      }
      if (
        elem.style.lineStyle === 'crossed' ||
        elem.tikzCommand?.includes('crosses') ||
        elem.tikzCommand?.includes('decorations.pathmorphing')
      ) {
        neededLibraries.add('decorations.pathmorphing');
        neededLibraries.add('decorations.shapes');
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
        if (regPkg.name === 'circuitikz') {
          neededPackages.add('circuitikz');
        } else if (regPkg.name === 'tikz-logic') {
          neededLibraries.add('circuits.logic.US');
        } else if (regPkg.name === 'tikz-flowchart') {
          neededLibraries.add('shapes.geometric');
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
    if (preamble) {
      preamble += '\n';
    }

    let output = '';
    output += preamble;
    output += `\\begin{tikzpicture}${pictureOptions}\n\n`;

    elements.forEach(elem => {
      const xVal = this.fromCanvasX(elem.x).toFixed(2);
      const yVal = this.fromCanvasY(elem.y).toFixed(2);

      let cmd = elem.tikzCommand;
      if (!cmd) return;

      if (elem.name === 'Right bracket' || elem.name === 'Left bracket') {
        const isLeft = elem.style.bracketDirection === 'left' || elem.name === 'Left bracket';
        const mirrorStr = isLeft ? ', mirror' : '';
        const amp = elem.style.bracketAmplitude
          ? Math.max(2, Math.round(elem.style.bracketAmplitude * (28.452756 / 80)))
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

      // Handle style options insertion into TikZ command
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
        if (elem.style.lineStyle === 'dotted') {
          opts.push('dotted');
        } else if (elem.style.lineStyle === 'dashed') {
          opts.push('dashed');
        }
      }
      if (elem.style.rawColor) {
        const raw = elem.style.rawColor;
        if (raw.includes(',') || raw.includes(' ')) {
          opts.push(`color={${raw}}`);
        } else {
          opts.push(`color=${raw}`);
        }
      } else if (elem.style.color) {
        const tuple = parseColorToRgbTuple(elem.style.color);
        if (tuple) {
          opts.push(`color={rgb,255:red,${tuple[0]};green,${tuple[1]};blue,${tuple[2]}}`);
        } else {
          opts.push(`color=${elem.style.color}`);
        }
      }

      if (opts.length > 0) {
        const hasColor = opts.some(o => o.startsWith('color='));
        const hasLineWidth = opts.some(o => o.startsWith('line width='));
        const hasLineStyle = opts.some(
          o => o === 'dotted' || o === 'dashed' || o.includes('crosses')
        );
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
                .replace(/(?:color|draw|fill)=(?:\{[^}]*\}|[^,\]]+)/g, '')
                .replace(/,,+/g, ',');
            }
            if (hasLineWidth || isCrossed) {
              inner = inner.replace(/line width=[^,\]]+/g, '').replace(/,,+/g, ',');
            }
            if (hasLineStyle) {
              inner = inner
                .replace(/\b(dotted|dashed|solid|thick)\b/g, '')
                .replace(/decorate\b/g, '')
                .replace(/decoration=\{[^}]*\}/g, '')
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

      let formattedLabel = elem.label || '';
      if (formattedLabel) {
        if (elem.style.bold && !formattedLabel.includes('\\textbf{')) {
          formattedLabel = `\\textbf{${formattedLabel}}`;
        }
        if (elem.style.italic && !formattedLabel.includes('\\textit{')) {
          formattedLabel = `\\textit{${formattedLabel}}`;
        }
        if (!formattedLabel.includes('$') && /\\[a-zA-Z]+|[_^]/.test(formattedLabel)) {
          formattedLabel = `$${formattedLabel}$`;
        }
      }

      const fontCommand =
        elem.style.fontSize <= 6
          ? '\\tiny'
          : elem.style.fontSize <= 8
            ? '\\scriptsize'
            : elem.style.fontSize <= 9
              ? '\\footnotesize'
              : elem.style.fontSize <= 10
                ? '\\small'
                : elem.style.fontSize <= 12
                  ? '\\normalsize'
                  : elem.style.fontSize <= 14
                    ? '\\large'
                    : elem.style.fontSize <= 18
                      ? '\\Large'
                      : elem.style.fontSize <= 20
                        ? '\\LARGE'
                        : elem.style.fontSize <= 24
                          ? '\\huge'
                          : '\\Huge';

      cmd = cmd.replace(/{x}/g, xVal);
      cmd = cmd.replace(/{y}/g, yVal);
      if (!formattedLabel) {
        cmd = cmd.replace(/,\s*l\s*=\s*\{\{label\}\}/g, '').replace(/,\s*l\s*=\s*\{label\}/g, '');
      }
      cmd = cmd.replace(/{label}/g, formattedLabel);
      cmd = cmd.replace(/{fontSize}/g, fontCommand);

      if (elem.x2 !== undefined && elem.y2 !== undefined) {
        const x2Val = this.fromCanvasX(elem.x2).toFixed(2);
        const y2Val = this.fromCanvasY(elem.y2).toFixed(2);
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
