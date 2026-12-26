import { Pos } from 'obsidian';

// This is the single, lightweight data structure for our plugin.
export interface EquationBlock {
  // Core properties
  $file: string;
  $type: 'equation';
  $blockId?: string;
  $pos: Pos;
  $position: { start: number; end: number };

  // Equation-specific properties
  $mathText: string;
  $manualTag: string | null;
  $legacyNumericTag?: string | null;
  $isStarredTag?: boolean;
  $label?: string;
  $display?: string;

  // Properties added during processing
  $printName: string | null;
  $refName: string | null;
  $ordinal?: number;
  $index?: number;
  $subIndices?: Set<number>;
  $supplementAlias?: string;
  $isSupplement?: boolean;
}
