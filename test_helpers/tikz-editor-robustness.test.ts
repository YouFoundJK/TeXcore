import { TikzCodec } from '../src/features/tikz-editor/utils/tikz-codec';
import {
  evalTikzMath,
  expandForeachLoops,
  parseTikzPoint
} from '../src/features/tikz-editor/utils/tikz-math-eval';
import {
  alignElements,
  constrainAngle,
  distributeElements,
  findMagneticSnapPoint,
  flipElements,
  reorderElements,
  repeatElementsArray,
  rotateSelection90
} from '../src/features/tikz-editor/utils/transform-tools';
import { type EditorElement, type EditorElementStyle } from '../src/features/tikz-editor/types';

describe('TikZ editor robustness suite', () => {
  const defaultStyle: EditorElementStyle = {
    bold: false,
    italic: false,
    math: false,
    color: '',
    fontSize: 12,
    thickness: 1.0
  };

  let idCounter = 0;
  const codec = new TikzCodec(
    x => 2000 + x * 80,
    y => 2000 - y * 80,
    x => (x - 2000) / 80,
    y => -(y - 2000) / 80,
    () => `id_${++idCounter}`,
    defaultStyle
  );

  beforeEach(() => {
    idCounter = 0;
  });

  describe('User coupled-pendulum diagram', () => {
    const coupledPendulum = `\\begin{tikzpicture}
  % Ceiling support
  \\draw[thick] (-0.4, 2.5) -- (3.8, 2.5);
  \\foreach \\x in {-0.3, -0.1, ..., 3.7} {
    \\draw[thin] (\\x, 2.5) -- (\\x + 0.12, 2.66);
  }

  % Equilibrium vertical dashed lines
  \\draw[dashed, thin] (0.5, 2.5) -- (0.5, 0.2);
  \\draw[dashed, thin] (2.6, 2.5) -- (2.6, 0.2);

  % Pendulum rods (length l = 2.0)
  \\draw[thick] (0.5, 2.5) -- (0.95, 0.55) node[midway, left] {$\\ell$};
  \\draw[thick] (2.6, 2.5) -- (3.30, 0.63) node[midway, right] {$\\ell$};

  % Coupling spring between bobs
  \\draw (1.05, 0.55) -- (1.28, 0.56)
    -- (1.38, 0.68) -- (1.56, 0.45) -- (1.74, 0.69) -- (1.92, 0.47)
    -- (2.10, 0.71) -- (2.28, 0.49) -- (2.46, 0.72) -- (2.64, 0.50)
    -- (2.82, 0.73) -- (2.96, 0.62) -- (3.20, 0.63);
  \\node[above] at (2.13, 0.73) {$k$};

  % Pendulum bobs
  \\draw[fill=white, thick] (0.95, 0.55) circle (0.10) node[left=3pt] {$m$};
  \\draw[fill=white, thick] (3.30, 0.63) circle (0.10) node[right=3pt] {$m$};

  % Displacement arrows
  \\draw[<->] (0.5, 0.18) -- (0.95, 0.18) node[midway, below] {$\\eta_1$};
  \\draw[<->] (2.6, 0.18) -- (3.30, 0.18) node[midway, below] {$\\eta_2$};
\\end{tikzpicture}`;

    it('parses every single element with zero passthrough statements', () => {
      const result = codec.parse(coupledPendulum);
      expect(result.passthroughStatements).toBeUndefined();

      // 1 ceiling + 21 hatch ticks + 2 dashed eq lines + 2 rods + 1 spring polyline + 1 k node + 2 bobs + 2 double arrows = 32
      expect(result.elements.length).toBe(32);

      // Dashed equilibrium lines
      const dashedLines = result.elements.filter(
        e => e.type === 'wire' && e.style.lineStyle === 'dashed'
      );
      expect(dashedLines.length).toBe(2);

      // Pendulum rods with inline labels
      const rodLabels = result.elements.filter(e => e.type === 'wire' && e.label === '$\\ell$');
      expect(rodLabels.length).toBe(2);
      expect(rodLabels.map(r => r.style.labelPosition).sort()).toEqual(['left', 'right']);

      // 13-point coupling spring polyline
      const spring = result.elements.find(e => e.type === 'polyline');
      expect(spring).toBeDefined();
      expect(spring?.points?.length).toBe(13);

      // Spring label k positioned above
      const kNode = result.elements.find(e => e.type === 'text' && e.label === '$k$');
      expect(kNode).toBeDefined();
      expect(kNode?.style.labelPosition).toBe('above');

      // White-filled pendulum bobs with labels
      const bobs = result.elements.filter(e => e.type === 'component' && e.label === '$m$');
      expect(bobs.length).toBe(2);
      bobs.forEach(b => {
        expect(b.style.rawFillColor).toBe('white');
        expect(b.style.fillColor).toBe('#ffffff');
        expect(b.radius).toBeCloseTo(2.85, 1);
        expect(b.style.labelOffsetPt).toBe(3);
      });
      expect(bobs.map(b => b.style.labelPosition).sort()).toEqual(['left', 'right']);

      // Double-headed displacement arrows with labels
      const arrows = result.elements.filter(e => e.type === 'wire' && e.style.arrowEnd === 'both');
      expect(arrows.length).toBe(2);
      expect(arrows.map(a => a.label).sort()).toEqual(['$\\eta_1$', '$\\eta_2$']);
      arrows.forEach(a => expect(a.style.labelPosition).toBe('below'));
    });

    it('round-trips cleanly preserving all elements and key TikZ semantics', () => {
      const parsed = codec.parse(coupledPendulum);
      const generated = codec.generate(parsed.elements, parsed.pictureOptions);
      expect(generated).toContain('<->');
      expect(generated).toContain('fill=white');
      expect(generated).toContain('$\\ell$');
      expect(generated).toContain('$\\eta_1$');
      expect(generated).toContain('$\\eta_2$');
      expect(generated).toContain('$m$');
      expect(generated).toContain('$k$');

      const reparsed = codec.parse(generated);
      expect(reparsed.passthroughStatements).toBeUndefined();
      expect(reparsed.elements.length).toBe(parsed.elements.length);
    });
  });

  describe('tikz-math-eval utilities', () => {
    it('evaluates arithmetic, trig, units, and functions safely', () => {
      expect(evalTikzMath('2 + 3 * 4')).toBe(14);
      expect(evalTikzMath('(1.5 + 0.5) / 2')).toBe(1);
      expect(evalTikzMath('cos(60)')).toBeCloseTo(0.5, 5);
      expect(evalTikzMath('sin(90)')).toBeCloseTo(1, 5);
      expect(evalTikzMath('sqrt(9)')).toBe(3);
      expect(evalTikzMath('10mm', 'cm')).toBeCloseTo(1, 5);
      expect(evalTikzMath('2cm', 'pt')).toBeCloseTo(56.9055, 2);
      expect(evalTikzMath('invalid')).toBeNull();
    });

    it('expands float stepped, multi-variable, and braced foreach loops cleanly', () => {
      const braced = `\\foreach \\x in {-0.3, -0.1, ..., 0.3} {\n  \\draw (\\x, 0) -- (\\x + 0.1, 1);\n}`;
      const exp = expandForeachLoops(braced);
      expect(exp).not.toContain('{');
      expect(exp).not.toContain('}');
      expect(exp.split('\n').length).toBe(4);

      const multi = `\\foreach \\x/\\lbl in {0/A, 1/B} \\node at (\\x, 0) {\\lbl};`;
      const expMulti = expandForeachLoops(multi);
      expect(expMulti).toContain('\\node at (0, 0) {A};');
      expect(expMulti).toContain('\\node at (1, 0) {B};');
    });

    it('parses polar, relative, and calc coordinates', () => {
      const named = new Map([
        ['A', { x: 0, y: 0 }],
        ['B', { x: 4, y: 2 }]
      ]);

      const polar = parseTikzPoint('(60:2)', { x: 0, y: 0 }, named);
      expect(polar?.point.x).toBeCloseTo(1, 5);
      expect(polar?.point.y).toBeCloseTo(Math.sqrt(3), 5);

      const rel = parseTikzPoint('++(1, 2)', { x: 0, y: 0 }, named, { x: 3, y: 4 });
      expect(rel?.point).toEqual({ x: 4, y: 6 });
      expect(rel?.updatesCurrent).toBe(true);

      const relNoUpdate = parseTikzPoint('+(1, -1)', { x: 0, y: 0 }, named, { x: 3, y: 4 });
      expect(relNoUpdate?.point).toEqual({ x: 4, y: 3 });
      expect(relNoUpdate?.updatesCurrent).toBe(false);

      const interp = parseTikzPoint('($(A)!0.5!(B)$)', { x: 0, y: 0 }, named);
      expect(interp?.point).toEqual({ x: 2, y: 1 });
    });
  });

  describe('New building blocks round-trip', () => {
    it('parses and generates standard rectangles, ellipses, springs, curves, orthogonal wires, and automata', () => {
      const src = `
\\begin{tikzpicture}
  \\draw[fill=blue!20, rounded corners=4pt] (0, 0) rectangle (2, 1);
  \\draw (4, 0) ellipse (1.2 and 0.6);
  \\draw[decorate, decoration={coil, aspect=0.4, segment length=5pt, amplitude=4pt}] (0, -2) -- (3, -2);
  \\draw[decorate, decoration={zigzag, segment length=6pt, amplitude=3.5pt}] (0, -3) -- (3, -3);
  \\draw[decorate, decoration={snake, amplitude=3pt, segment length=10pt}] (0, -4) -- (3, -4);
  \\draw[->] (0, -5) to[bend left=30] (3, -5);
  \\draw (0, -6) |- (2, -7);
  \\draw[|<->|] (0, -8) -- (2, -8) node[midway, below] {$d$};
  \\node[state, accepting] at (5, -2) {$q_f$};
\\end{tikzpicture}
`;
      const parsed = codec.parse(src);
      expect(parsed.passthroughStatements).toBeUndefined();
      expect(parsed.elements.some(e => e.name === 'Rounded box')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Ellipse')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Spring (Coil)')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Spring (Zigzag)')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Wave')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Curved arrow')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Orthogonal wire')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Dimension' && e.label === '$d$')).toBe(true);
      expect(parsed.elements.some(e => e.name === 'Accepting state')).toBe(true);

      const gen = codec.generate(parsed.elements, parsed.pictureOptions);
      expect(gen).toContain('\\usetikzlibrary{decorations.pathmorphing}');
      expect(gen).toContain('\\usetikzlibrary{automata}');
      expect(gen).toContain('to[bend left=30]');
      expect(gen).toContain('|-');
      expect(gen).toContain('|<->|');
    });
  });

  describe('CAD transform tools', () => {
    const mk = (id: string, x: number, y: number, w = 1, h = 1): EditorElement => ({
      id,
      type: 'component',
      name: 'Rectangle',
      x,
      y,
      width: w,
      height: h,
      label: '',
      rotation: 0,
      style: { ...defaultStyle },
      svgMarkup: '',
      tikzCommand: ''
    });

    it('aligns, distributes, flips, rotates, reorders, and repeats elements accurately', () => {
      const els = [mk('a', 100, 100), mk('b', 300, 200), mk('c', 250, 300)];
      const all = new Set(['a', 'b', 'c']);

      const alignedLeft = alignElements(els, all, 'left', 80);
      expect(alignedLeft.every(e => e.x === 100)).toBe(true);

      const distributed = distributeElements(els, all, 'horizontal', 80);
      const xs = distributed.map(e => e.x).sort((m, n) => m - n);
      expect(xs).toEqual([100, 200, 300]);

      const flipped = flipElements([mk('a', 100, 100), mk('b', 300, 100)], new Set(['a']), 'horizontal', 80);
      expect(flipped[0].x).toBe(100);

      const rot = rotateSelection90([mk('a', 0, 0, 2, 1)], new Set(['a']), 'cw', 80);
      expect(rot[0].width).toBe(1);
      expect(rot[0].height).toBe(2);
      expect(rot[0].rotation).toBe(90);

      const reordered = reorderElements(els, new Set(['a']), 'front');
      expect(reordered[reordered.length - 1].id).toBe('a');

      let cid = 0;
      const repeats = repeatElementsArray([mk('a', 0, 0)], 3, 1, 0, 80, () => `r_${++cid}`);
      expect(repeats.map(r => r.x)).toEqual([80, 160, 240]);
    });

    it('constrains angles and snaps magnetically to nearby vertices', () => {
      const constrained = constrainAngle(0, 0, 100, 2, 15);
      expect(Math.abs(constrained.y)).toBeLessThanOrEqual(2);

      const snap = findMagneticSnapPoint(104, 198, [mk('a', 100, 200)], undefined, 10);
      expect(snap).toEqual({ x: 100, y: 200 });
    });
  });

  describe('Verification inspector regression fixes', () => {
    it('does not falsely join disconnected move-to subpaths into one polyline', () => {
      const src = `
\\begin{tikzpicture}
  \\draw[thick] (0, 0) -- (1, 0) (2, 0) -- (3, 0);
\\end{tikzpicture}
`;
      const parsed = codec.parse(src);
      expect(parsed.elements.some(e => e.type === 'polyline')).toBe(false);
      expect(parsed.passthroughStatements?.some(s => s.includes('(2, 0) -- (3, 0)'))).toBe(true);
    });

    it('parses and generates Cross marker without merging strokes', () => {
      const src = `
\\begin{tikzpicture}
  \\draw (1.00, 2.00) +(-0.12,-0.12) -- +(0.12,0.12) +(-0.12,0.12) -- +(0.12,-0.12);
\\end{tikzpicture}
`;
      const parsed = codec.parse(src);
      expect(parsed.passthroughStatements).toBeUndefined();
      expect(parsed.elements.length).toBe(1);
      expect(parsed.elements[0].name).toBe('Cross marker');
    });

    it('preserves coil/zigzag/snake decorations when applying dashed/dotted line styles', () => {
      const spring = codec.parse(
        `\\begin{tikzpicture}\n\\draw[decorate, decoration={coil, aspect=0.4, segment length=5pt, amplitude=4pt}] (0, 0) -- (2, 0);\n\\end{tikzpicture}`
      ).elements[0];
      expect(spring.name).toBe('Spring (Coil)');
      spring.style.lineStyle = 'dashed';
      const gen = codec.generate([spring], '');
      expect(gen).toContain('dashed');
      expect(gen).toContain('decorate');
      expect(gen).toContain('coil');
    });

    it('round-trips Ellipse label, Arc inline label, and Diamond size', () => {
      const src = `
\\begin{tikzpicture}
  \\draw (0, 0) ellipse (1.20 and 0.60) node[midway] {$E$};
  \\draw (2, 0) ++(0:0.60) arc (0:60:0.60) node[midway, above] {$\\theta$};
\\end{tikzpicture}
`;
      const parsed = codec.parse(src);
      expect(parsed.passthroughStatements).toBeUndefined();
      const ell = parsed.elements.find(e => e.name === 'Ellipse');
      const arc = parsed.elements.find(e => e.name === 'Arc');
      expect(ell?.label).toBe('$E$');
      expect(arc?.label).toBe('$\\theta$');

      const gen = codec.generate(parsed.elements, '');
      expect(gen).toContain('ellipse (1.20 and 0.60) node[midway] {$E$}');
      expect(gen).toContain('arc (0:60:0.60) node[midway, above] {$\\theta$}');

      const diamond: EditorElement = {
        id: 'd1',
        type: 'component',
        name: 'Diamond',
        x: 2000,
        y: 2000,
        width: 2.0,
        height: 1.0,
        label: '$D$',
        rotation: 0,
        style: { ...defaultStyle },
        svgMarkup: '',
        tikzCommand: ''
      };
      const diamondGen = codec.generate([diamond], '');
      expect(diamondGen).toContain('(0.00, 0.50) -- (1.00, 0.00) -- (0.00, -0.50) -- (-1.00, 0.00) -- cycle node[midway] {$D$}');
    });
  });
});
