/**
 * Single Source of Truth color parsing & formatting utilities.
 * Shared by custom callouts, TikZ codec, and TikZ text renderer.
 */

export type RgbTuple = [number, number, number];

const RGB_FUNC_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i;
const RGB_TRIPLET_RE = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/;

function isValidByte(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= 255;
}

/**
 * Normalizes a 3-digit (`#rgb`) or 6-digit (`#rrggbb`) hex string into lowercase `#rrggbb`.
 * Returns `null` if the input is not a valid hex color.
 */
export function normalizeHexColor(colorStr: string): string | null {
  const trimmed = colorStr.trim();
  if (!trimmed.startsWith('#')) return null;
  let hex = trimmed.slice(1);
  if (hex.length === 3 && /^[0-9a-f]{3}$/i.test(hex)) {
    hex = hex
      .split('')
      .map(c => c + c)
      .join('');
  }
  if (hex.length === 6 && /^[0-9a-f]{6}$/i.test(hex)) {
    return `#${hex.toLowerCase()}`;
  }
  return null;
}

/**
 * Parses `#rgb`, `#rrggbb`, `rgb(r,g,b)`, `rgba(r,g,b,a)`, or `"r, g, b"` into `[r, g, b]`.
 * Rejects out-of-range channel values (> 255).
 */
export function parseColorToRgbTuple(colorStr: string): RgbTuple | null {
  const trimmed = colorStr.trim();
  if (!trimmed) return null;

  const funcMatch = trimmed.match(RGB_FUNC_RE);
  if (funcMatch) {
    const r = Number.parseInt(funcMatch[1], 10);
    const g = Number.parseInt(funcMatch[2], 10);
    const b = Number.parseInt(funcMatch[3], 10);
    return isValidByte(r) && isValidByte(g) && isValidByte(b) ? [r, g, b] : null;
  }

  const tripletMatch = trimmed.match(RGB_TRIPLET_RE);
  if (tripletMatch) {
    const r = Number.parseInt(tripletMatch[1], 10);
    const g = Number.parseInt(tripletMatch[2], 10);
    const b = Number.parseInt(tripletMatch[3], 10);
    return isValidByte(r) && isValidByte(g) && isValidByte(b) ? [r, g, b] : null;
  }

  const normalized = normalizeHexColor(trimmed);
  if (normalized) {
    const r = Number.parseInt(normalized.slice(1, 3), 16);
    const g = Number.parseInt(normalized.slice(3, 5), 16);
    const b = Number.parseInt(normalized.slice(5, 7), 16);
    return [r, g, b];
  }

  return null;
}

/**
 * Formats a color string into an Obsidian CSS RGB triplet (`"r, g, b"`), or `""` if invalid.
 */
export function formatColorToRgb(colorStr: string): string {
  const tuple = parseColorToRgbTuple(colorStr);
  return tuple ? `${tuple[0]}, ${tuple[1]}, ${tuple[2]}` : '';
}

/**
 * Converts a CSS color (`#rgb`, `#rrggbb`, `rgb(...)`, `r, g, b`) into a valid TeX/xcolor
 * specification (`{rgb,255:red,R;green,G;blue,B}`) so raw `#` never crashes TeX.
 * Returns `null` for theme variables / `currentColor` / empty strings.
 */
export function colorToTikzOptionValue(colorStr: string): string | null {
  const trimmed = colorStr.trim();
  if (!trimmed || trimmed === 'currentColor' || trimmed.startsWith('var(')) {
    return null;
  }
  const tuple = parseColorToRgbTuple(trimmed);
  if (tuple) {
    return `{rgb,255:red,${tuple[0]};green,${tuple[1]};blue,${tuple[2]}}`;
  }
  if (/^[a-zA-Z]+(?:![a-zA-Z0-9!]+)*$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}
