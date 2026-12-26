/**
 * Safe recursive-descent math expression evaluator, balanced \foreach loop expander,
 * and TikZ coordinate parser (Cartesian, math expressions, units, polar, relative,
 * named coordinates/anchors, and calc interpolation/offset).
 *
 * Never uses eval() or Function().
 */

import { PT_PER_CM } from '../constants';

const MM_PER_CM = 10;
const CM_PER_IN = 2.54;
const PT_PER_IN = 72.27;

export function unitFactor(unit: string | undefined, defaultUnit: 'cm' | 'pt'): number {
  const u = (unit ?? defaultUnit).toLowerCase();
  if (defaultUnit === 'cm') {
    if (u === 'cm') return 1;
    if (u === 'mm') return 1 / MM_PER_CM;
    if (u === 'pt') return 1 / PT_PER_CM;
    if (u === 'in') return CM_PER_IN;
    return 1;
  }
  // defaultUnit === 'pt'
  if (u === 'pt') return 1;
  if (u === 'cm') return PT_PER_CM;
  if (u === 'mm') return PT_PER_CM / MM_PER_CM;
  if (u === 'in') return PT_PER_IN;
  return 1;
}

class MathParser {
  private pos = 0;

  constructor(
    private input: string,
    private defaultUnit: 'cm' | 'pt'
  ) {}

  public parse(): number | null {
    this.skipWs();
    if (this.pos >= this.input.length) return null;
    const val = this.parseExpression();
    this.skipWs();
    if (val === null || !Number.isFinite(val) || this.pos !== this.input.length) {
      return null;
    }
    return val;
  }

  private skipWs(): void {
    while (this.pos < this.input.length && /\s/.test(this.input[this.pos])) {
      this.pos++;
    }
  }

  private parseExpression(): number | null {
    let left = this.parseTerm();
    if (left === null) return null;
    while (true) {
      this.skipWs();
      const ch = this.input[this.pos];
      if (ch === '+' || ch === '-') {
        this.pos++;
        const right = this.parseTerm();
        if (right === null) return null;
        left = ch === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  private parseTerm(): number | null {
    let left = this.parseUnary();
    if (left === null) return null;
    while (true) {
      this.skipWs();
      const ch = this.input[this.pos];
      if (ch === '*' || ch === '/') {
        this.pos++;
        const right = this.parseUnary();
        if (right === null) return null;
        if (ch === '/') {
          if (Math.abs(right) < 1e-12) return null;
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): number | null {
    this.skipWs();
    const ch = this.input[this.pos];
    if (ch === '+') {
      this.pos++;
      return this.parseUnary();
    }
    if (ch === '-') {
      this.pos++;
      const v = this.parseUnary();
      return v === null ? null : -v;
    }
    return this.parsePower();
  }

  private parsePower(): number | null {
    const base = this.parsePrimary();
    if (base === null) return null;
    this.skipWs();
    if (this.input[this.pos] === '^') {
      this.pos++;
      const exp = this.parseUnary();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  }

  private parsePrimary(): number | null {
    this.skipWs();
    if (this.pos >= this.input.length) return null;

    if (this.input[this.pos] === '(') {
      this.pos++;
      const val = this.parseExpression();
      this.skipWs();
      if (val === null || this.input[this.pos] !== ')') return null;
      this.pos++;
      return this.applyOptionalUnit(val);
    }

    // Number literal
    const rest = this.input.slice(this.pos);
    const numMatch = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
    if (numMatch) {
      this.pos += numMatch[0].length;
      const val = Number.parseFloat(numMatch[0]);
      if (!Number.isFinite(val)) return null;
      return this.applyOptionalUnit(val);
    }

    // Identifier (constant or function)
    const idMatch = rest.match(/^[a-zA-Z]+/);
    if (idMatch) {
      const name = idMatch[0].toLowerCase();
      this.pos += idMatch[0].length;
      this.skipWs();

      if (name === 'pi') {
        return this.applyOptionalUnit(Math.PI);
      }
      if (name === 'e' && this.input[this.pos] !== '(') {
        return this.applyOptionalUnit(Math.E);
      }

      if (this.input[this.pos] === '(') {
        this.pos++;
        const args: number[] = [];
        this.skipWs();
        if (this.input[this.pos] !== ')') {
          while (true) {
            const arg = this.parseExpression();
            if (arg === null) return null;
            args.push(arg);
            this.skipWs();
            if (this.input[this.pos] === ',') {
              this.pos++;
            } else {
              break;
            }
          }
        }
        this.skipWs();
        if (this.input[this.pos] !== ')') return null;
        this.pos++;

        const result = this.callFunction(name, args);
        return result === null ? null : this.applyOptionalUnit(result);
      }
    }

    return null;
  }

  private applyOptionalUnit(val: number): number {
    const rest = this.input.slice(this.pos);
    const unitMatch = rest.match(/^\s*(cm|mm|pt|in)(?![a-zA-Z])/i);
    if (unitMatch) {
      this.pos += unitMatch[0].length;
      return val * unitFactor(unitMatch[1], this.defaultUnit);
    }
    return val;
  }

  private callFunction(name: string, args: number[]): number | null {
    const degToRad = Math.PI / 180;
    if (name === 'sin' && args.length === 1) return Math.sin(args[0] * degToRad);
    if (name === 'cos' && args.length === 1) return Math.cos(args[0] * degToRad);
    if (name === 'tan' && args.length === 1) return Math.tan(args[0] * degToRad);
    if (name === 'sqrt' && args.length === 1 && args[0] >= 0) return Math.sqrt(args[0]);
    if (name === 'abs' && args.length === 1) return Math.abs(args[0]);
    if (name === 'veclen' && args.length === 2) return Math.hypot(args[0], args[1]);
    if (name === 'min' && args.length >= 1) return Math.min(...args);
    if (name === 'max' && args.length >= 1) return Math.max(...args);
    return null;
  }
}

export function evalTikzMath(expr: string, defaultUnit: 'cm' | 'pt' = 'cm'): number | null {
  let cleaned = expr.trim();
  if (!cleaned) return null;
  // Unwrap optional outer braces
  while (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  const parser = new MathParser(cleaned, defaultUnit);
  return parser.parse();
}

function formatNumberClean(val: number): string {
  const rounded = Number(val.toFixed(6));
  return Object.is(rounded, -0) ? '0' : rounded.toString();
}

function findMatchingDelimiter(
  str: string,
  openIndex: number,
  openChar: string,
  closeChar: string
): number {
  let depth = 0;
  for (let i = openIndex; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < str.length) {
      i++;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelCommas(str: string): string[] {
  const items: string[] = [];
  let current = '';
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < str.length) {
      current += ch + str[i + 1];
      i++;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);

    if (ch === ',' && braceDepth === 0 && parenDepth === 0) {
      items.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '') {
    items.push(current.trim());
  }
  return items;
}

function expandForeachValues(valuesStr: string): string[] {
  const rawItems = splitTopLevelCommas(valuesStr);
  const result: string[] = [];
  const maxItems = 500;

  for (let i = 0; i < rawItems.length && result.length < maxItems; i++) {
    const item = rawItems[i];
    if (item === '...') {
      if (i + 1 >= rawItems.length || result.length === 0) continue;
      const endStr = rawItems[i + 1];
      const endNum = evalTikzMath(endStr, 'cm');
      const prevStr = result[result.length - 1];
      const prevNum = evalTikzMath(prevStr, 'cm');
      if (prevNum !== null && endNum !== null) {
        let step: number;
        if (result.length >= 2) {
          const prevPrevNum = evalTikzMath(result[result.length - 2], 'cm');
          if (prevPrevNum !== null && Math.abs(prevNum - prevPrevNum) > 1e-12) {
            step = prevNum - prevPrevNum;
          } else {
            step = prevNum <= endNum ? 1 : -1;
          }
        } else {
          step = prevNum <= endNum ? 1 : -1;
        }
        const eps = Math.abs(step) * 1e-4 + 1e-7;
        if (step > 0) {
          for (let v = prevNum + step; v <= endNum + eps && result.length < maxItems; v += step) {
            result.push(formatNumberClean(v));
          }
        } else if (step < 0) {
          for (let v = prevNum + step; v >= endNum - eps && result.length < maxItems; v += step) {
            result.push(formatNumberClean(v));
          }
        }
        i++; // skip endStr since we already expanded up to it
        continue;
      }
      // Fallback: skip
      continue;
    }

    // Compact range without commas: e.g. 1...5 or -2...2
    const compactMatch = item.match(/^(-?\d+(?:\.\d+)?)\s*\.\.\.\s*(-?\d+(?:\.\d+)?)$/);
    if (compactMatch) {
      const start = Number.parseFloat(compactMatch[1]);
      const end = Number.parseFloat(compactMatch[2]);
      const step = start <= end ? 1 : -1;
      for (
        let v = start;
        (step > 0 ? v <= end + 1e-7 : v >= end - 1e-7) && result.length < maxItems;
        v += step
      ) {
        result.push(formatNumberClean(v));
      }
      continue;
    }

    result.push(item);
  }

  return result;
}

function expandForeachPass(source: string): { output: string; changed: boolean } {
  let output = '';
  let changed = false;
  let pos = 0;

  while (pos < source.length) {
    const idx = source.indexOf('\\foreach', pos);
    if (idx === -1) {
      output += source.slice(pos);
      break;
    }

    // Ensure token boundary after \foreach
    const afterCmd = source[idx + 8];
    if (afterCmd && /[a-zA-Z]/.test(afterCmd)) {
      output += source.slice(pos, idx + 8);
      pos = idx + 8;
      continue;
    }

    output += source.slice(pos, idx);
    let cursor = idx + 8;

    const skipWs = () => {
      while (cursor < source.length && /\s/.test(source[cursor])) cursor++;
    };

    // Optional [...] options (e.g. [count=\i] or [count=\i from 0])
    let countVar: string | null = null;
    let countStart = 1;
    skipWs();
    if (source[cursor] === '[') {
      const closeBracket = findMatchingDelimiter(source, cursor, '[', ']');
      if (closeBracket === -1) {
        output += source.slice(idx, idx + 8);
        pos = idx + 8;
        continue;
      }
      const opts = source.slice(cursor + 1, closeBracket);
      const countMatch = opts.match(/count\s*=\s*\\([a-zA-Z][a-zA-Z0-9_]*)(?:\s+from\s+(-?\d+))?/);
      if (countMatch) {
        countVar = countMatch[1];
        countStart = countMatch[2] !== undefined ? Number.parseInt(countMatch[2], 10) : 1;
      }
      cursor = closeBracket + 1;
    }

    // Parse variable tuple: \x or \x/\y/...
    const varNames: string[] = [];
    skipWs();
    while (source[cursor] === '\\') {
      const varMatch = source.slice(cursor).match(/^\\([a-zA-Z][a-zA-Z0-9_]*)/);
      if (!varMatch) break;
      varNames.push(varMatch[1]);
      cursor += varMatch[0].length;
      skipWs();
      if (source[cursor] === '/') {
        cursor++;
        skipWs();
      } else {
        break;
      }
    }

    // Expect `in`
    skipWs();
    if (varNames.length === 0 || !source.slice(cursor).startsWith('in')) {
      output += source.slice(idx, cursor);
      pos = cursor;
      continue;
    }
    const afterIn = source[cursor + 2];
    if (afterIn && /[a-zA-Z]/.test(afterIn)) {
      output += source.slice(idx, cursor + 2);
      pos = cursor + 2;
      continue;
    }
    cursor += 2;
    skipWs();

    // Expect balanced `{values}`
    if (source[cursor] !== '{') {
      output += source.slice(idx, cursor);
      pos = cursor;
      continue;
    }
    const valuesClose = findMatchingDelimiter(source, cursor, '{', '}');
    if (valuesClose === -1) {
      output += source.slice(idx, cursor);
      pos = cursor;
      continue;
    }
    const valuesStr = source.slice(cursor + 1, valuesClose);
    cursor = valuesClose + 1;
    skipWs();

    // Read body: either balanced `{ ... }` (strip outer braces) or up to `;` at depth 0
    let body = '';
    if (source[cursor] === '{') {
      const bodyClose = findMatchingDelimiter(source, cursor, '{', '}');
      if (bodyClose === -1) {
        output += source.slice(idx, cursor);
        pos = cursor;
        continue;
      }
      body = source.slice(cursor + 1, bodyClose);
      cursor = bodyClose + 1;
    } else {
      let braceDepth = 0;
      let bracketDepth = 0;
      const bodyStart = cursor;
      while (cursor < source.length) {
        const ch = source[cursor];
        if (ch === '\\' && cursor + 1 < source.length) {
          cursor += 2;
          continue;
        }
        if (ch === '{') braceDepth++;
        else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
        else if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
        if (ch === ';' && braceDepth === 0 && bracketDepth === 0) {
          cursor++;
          break;
        }
        cursor++;
      }
      body = source.slice(bodyStart, cursor);
    }

    const items = expandForeachValues(valuesStr);
    const expanded = items.map((item, itemIdx) => {
      let iterBody = body;
      const parts = varNames.length > 1 ? item.split('/') : [item];
      for (let vi = 0; vi < varNames.length; vi++) {
        const varName = varNames[vi];
        const rawVal = (parts[vi] ?? '').trim();
        const varRegex = new RegExp(`\\\\${varName}(?![a-zA-Z])`, 'g');
        const bracedRegex = new RegExp(`\\{\\\\${varName}\\}`, 'g');
        iterBody = iterBody.replace(bracedRegex, `{${rawVal}}`).replace(varRegex, rawVal);
      }
      if (countVar) {
        const countVal = String(countStart + itemIdx);
        const countRegex = new RegExp(`\\\\${countVar}(?![a-zA-Z])`, 'g');
        iterBody = iterBody.replace(countRegex, countVal);
      }
      return iterBody.trim();
    });

    output += expanded.join('\n');
    changed = true;
    pos = cursor;
  }

  return { output, changed };
}

export function expandForeachLoops(source: string): string {
  let curr = source;
  for (let pass = 0; pass < 10; pass++) {
    const { output, changed } = expandForeachPass(curr);
    curr = output;
    if (!changed) break;
  }
  return curr;
}

export interface ParsedTikzPoint {
  point: { x: number; y: number };
  updatesCurrent: boolean;
}

function splitTopLevelChar(str: string, sep: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current.trim());
  return parts;
}

/**
 * Parses a TikZ coordinate token such as:
 *   (1, 2), (\x + 0.12, 2.66), (45:2), +(0.5, 0), ++(0, 1),
 *   (A), (A.north east), ($(A)!0.5!(B)$), ($(A)+(0.5, -0.2)$)
 */
export function parseTikzPoint(
  rawToken: string,
  shift: { x: number; y: number },
  namedCoords?: Map<string, { x: number; y: number }>,
  lastPt?: { x: number; y: number }
): ParsedTikzPoint | null {
  const trimmed = rawToken.trim();
  let isRelative = false;
  let updatesCurrent = true;
  let coordStr = trimmed;

  if (coordStr.startsWith('++')) {
    isRelative = true;
    updatesCurrent = true;
    coordStr = coordStr.slice(2).trim();
  } else if (coordStr.startsWith('+')) {
    isRelative = true;
    updatesCurrent = false;
    coordStr = coordStr.slice(1).trim();
  }

  if (!coordStr.startsWith('(') || !coordStr.endsWith(')')) return null;
  const inner = coordStr.slice(1, -1).trim();
  if (!inner) return null;

  const applyRelative = (pt: { x: number; y: number }): ParsedTikzPoint => {
    if (isRelative && lastPt) {
      return {
        point: { x: lastPt.x + pt.x, y: lastPt.y + pt.y },
        updatesCurrent
      };
    }
    return {
      point: { x: pt.x + shift.x, y: pt.y + shift.y },
      updatesCurrent
    };
  };

  // Calc syntax: ($ ... $)
  if (inner.startsWith('$') && inner.endsWith('$')) {
    const calcExpr = inner.slice(1, -1).trim();
    // Interpolation: (A)!t!(B)
    const interpMatch = calcExpr.match(/^(\([^)]+\))\s*!\s*([^!]+)\s*!\s*(\([^)]+\))$/);
    if (interpMatch) {
      const p1 = parseTikzPoint(interpMatch[1], { x: 0, y: 0 }, namedCoords);
      const t = evalTikzMath(interpMatch[2], 'cm');
      const p2 = parseTikzPoint(interpMatch[3], { x: 0, y: 0 }, namedCoords);
      if (p1 && p2 && t !== null) {
        return applyRelative({
          x: p1.point.x + t * (p2.point.x - p1.point.x),
          y: p1.point.y + t * (p2.point.y - p1.point.y)
        });
      }
      return null;
    }
    // Offset: (A) + (dx, dy) or (A) - (dx, dy)
    const offsetMatch = calcExpr.match(/^(\([^)]+\))\s*([+-])\s*(\([^)]+\))$/);
    if (offsetMatch) {
      const p1 = parseTikzPoint(offsetMatch[1], { x: 0, y: 0 }, namedCoords);
      const p2 = parseTikzPoint(offsetMatch[3], { x: 0, y: 0 }, namedCoords);
      if (p1 && p2) {
        const sign = offsetMatch[2] === '-' ? -1 : 1;
        return applyRelative({
          x: p1.point.x + sign * p2.point.x,
          y: p1.point.y + sign * p2.point.y
        });
      }
      return null;
    }
    return null;
  }

  // Strip optional "canvas cs:" etc. isn't needed for normal TikZ; split on top-level comma or colon
  const commaParts = splitTopLevelChar(inner, ',');
  if (commaParts.length === 2) {
    const x = evalTikzMath(commaParts[0], 'cm');
    const y = evalTikzMath(commaParts[1], 'cm');
    if (x !== null && y !== null) {
      return applyRelative({ x, y });
    }
    return null;
  }

  // Polar coordinate: (angleExpr : radiusExpr)
  const colonParts = splitTopLevelChar(inner, ':');
  if (colonParts.length === 2) {
    const angleDeg = evalTikzMath(colonParts[0], 'cm');
    const radius = evalTikzMath(colonParts[1], 'cm');
    if (angleDeg !== null && radius !== null) {
      const rad = (angleDeg * Math.PI) / 180;
      return applyRelative({ x: radius * Math.cos(rad), y: radius * Math.sin(rad) });
    }
    return null;
  }

  // Named coordinate or node anchor: (A) or (A.north east)
  const namedMatch = inner.match(
    /^([A-Za-z0-9_:-]+)(?:\.(north east|north west|south east|south west|north|south|east|west|center))?$/
  );
  if (namedMatch && namedCoords) {
    const coord = namedCoords.get(namedMatch[1]);
    if (coord) {
      return {
        point: { x: coord.x + shift.x, y: coord.y + shift.y },
        updatesCurrent
      };
    }
  }

  return null;
}

/**
 * Convenience helper returning just the resolved {x, y} point (or null).
 */
export function resolveTikzPoint(
  rawToken: string,
  shift: { x: number; y: number },
  namedCoords?: Map<string, { x: number; y: number }>,
  lastPt?: { x: number; y: number }
): { x: number; y: number } | null {
  return parseTikzPoint(rawToken, shift, namedCoords, lastPt)?.point ?? null;
}
