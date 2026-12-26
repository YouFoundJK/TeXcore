import { ComponentTemplate, LineStyleType, TikzPackage } from './types';

export class AssetsManager {
  private static corePackages: ComponentTemplate[] = [
    // === BASIC (keep original 13 names verbatim for compatibility) ===
    {
      name: 'Text',
      type: 'text',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><text x="50%" y="60%" dominant-baseline="middle" text-anchor="middle" font-size="22" font-family="serif" font-weight="bold" fill="currentColor">Aa</text></svg>`,
      tikzCommand: '\\node[font={fontSize}] at ({x}, {y}) {{label}};'
    },
    {
      name: 'Wire',
      type: 'wire',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" stroke-width="2.5" /><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'End node',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="25" y2="20" stroke="currentColor" stroke-width="2" /><circle cx="25" cy="20" r="5" fill="currentColor" /></svg>`,
      tikzCommand: '\\fill ({x}, {y}) circle (2pt) node[anchor=west] {{label}};'
    },
    {
      name: 'Filled node',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="5" fill="currentColor" /></svg>`,
      tikzCommand: '\\fill ({x}, {y}) circle (2pt);'
    },
    {
      name: 'Open node',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="5" fill="none" stroke="currentColor" stroke-width="2" /></svg>`,
      tikzCommand: '\\draw ({x}, {y}) circle (2pt);'
    },
    {
      name: 'Junction node',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" stroke-width="2" /><line x1="20" y1="20" x2="20" y2="35" stroke="currentColor" stroke-width="2" /><circle cx="20" cy="20" r="5" fill="currentColor" /></svg>`,
      tikzCommand: '\\fill ({x}, {y}) circle (2.5pt);'
    },
    {
      name: 'Arrow',
      type: 'wire',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="30" y2="20" stroke="currentColor" stroke-width="2.5" /><polygon points="30,15 38,20 30,25" fill="currentColor"/><circle cx="5" cy="20" r="3" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt, -stealth] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Circle',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" stroke-width="2" /></svg>`,
      tikzCommand: '\\draw ({x}, {y}) circle (12pt);'
    },
    {
      name: 'Filled Circle',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="12" fill="currentColor" /></svg>`,
      tikzCommand: '\\fill ({x}, {y}) circle (12pt);'
    },
    {
      name: 'Rectangle',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><rect x="8" y="8" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" /></svg>`,
      tikzCommand: '\\draw ({x}, {y}) +(-0.4,-0.4) rectangle +(0.4,0.4);'
    },
    {
      name: 'Triangle',
      type: 'component',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><polygon points="20,8 8,30 32,30" fill="none" stroke="currentColor" stroke-width="2" /></svg>`,
      tikzCommand: '\\draw ({x}, {y}) +(0,0.4) -- +(-0.4,-0.3) -- +(0.4,-0.3) -- cycle;'
    },
    {
      name: 'Right bracket',
      type: 'wire',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 14 6 C 18 6, 20 10, 20 15 L 20 17 C 20 19, 23 20, 25 20 C 23 20, 20 21, 20 23 L 20 25 C 20 30, 18 34, 14 34" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="14" cy="6" r="2.5" fill="currentColor"/><circle cx="14" cy="34" r="2.5" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[decorate, decoration={brace, amplitude=6pt}] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Left bracket',
      type: 'wire',
      category: 'Basic',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 26 6 C 22 6, 20 10, 20 15 L 20 17 C 20 19, 17 20, 15 20 C 17 20, 20 21, 20 23 L 20 25 C 20 30, 22 34, 26 34" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="26" cy="6" r="2.5" fill="currentColor"/><circle cx="26" cy="34" r="2.5" fill="currentColor"/></svg>`,
      tikzCommand:
        '\\draw[decorate, decoration={brace, mirror, amplitude=6pt}] ({x}, {y}) -- ({x2}, {y2});'
    },

    // === LINES & ARROWS ===
    {
      name: 'Double arrow',
      type: 'wire',
      category: 'Lines & arrows',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="10" y1="20" x2="30" y2="20" stroke="currentColor" stroke-width="2.2" /><polygon points="10,15 3,20 10,25" fill="currentColor"/><polygon points="30,15 37,20 30,25" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt, stealth-stealth] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Dimension',
      type: 'wire',
      category: 'Lines & arrows',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="4" y1="12" x2="4" y2="28" stroke="currentColor" stroke-width="2"/><line x1="36" y1="12" x2="36" y2="28" stroke="currentColor" stroke-width="2"/><line x1="9" y1="20" x2="31" y2="20" stroke="currentColor" stroke-width="1.8"/><polygon points="10,16 4,20 10,24" fill="currentColor"/><polygon points="30,16 36,20 30,24" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt, |<->|] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Curved wire',
      type: 'wire',
      category: 'Lines & arrows',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 5 27 Q 20 7 35 27" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="5" cy="27" r="2.5" fill="currentColor"/><circle cx="35" cy="27" r="2.5" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt] ({x}, {y}) to[bend left=30] ({x2}, {y2});'
    },
    {
      name: 'Curved arrow',
      type: 'wire',
      category: 'Lines & arrows',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 5 27 Q 20 7 32 23" fill="none" stroke="currentColor" stroke-width="2.2"/><polygon points="28,24 35,28 34,19" fill="currentColor"/><circle cx="5" cy="27" r="2.5" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt, -stealth] ({x}, {y}) to[bend left=30] ({x2}, {y2});'
    },
    {
      name: 'Orthogonal wire',
      type: 'wire',
      category: 'Lines & arrows',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 7 30 L 7 10 L 33 10" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="7" cy="30" r="2.5" fill="currentColor"/><circle cx="33" cy="10" r="2.5" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt] ({x}, {y}) |- ({x2}, {y2});'
    },

    // === SHAPES & GEOMETRY ===
    {
      name: 'Rounded box',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><rect x="6" y="10" width="28" height="20" rx="5" ry="5" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
      tikzCommand: '\\draw[rounded corners=6pt] ({x1}, {y1}) rectangle ({x2}, {y2});'
    },
    {
      name: 'Ellipse',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><ellipse cx="20" cy="20" rx="14" ry="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
      tikzCommand: '\\draw ({x}, {y}) ellipse ({rx} and {ry});'
    },
    {
      name: 'Diamond',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><polygon points="20,6 34,20 20,34 6,20" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
      tikzCommand: '\\draw ({x}, {y}) +(0,0.5) -- +(0.5,0) -- +(0,-0.5) -- +(-0.5,0) -- cycle;'
    },
    {
      name: 'Arc',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 32 30 A 20 20 0 0 0 12 10" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="30" r="2" fill="currentColor"/></svg>`,
      tikzCommand: '\\draw ({x}, {y}) ++(0:0.60) arc (0:90:0.60);'
    },
    {
      name: 'Angle',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="8" y1="30" x2="34" y2="30" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2,2"/><line x1="8" y1="30" x2="29" y2="10" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2,2"/><path d="M 24 30 A 16 16 0 0 0 19.5 18.8" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
      tikzCommand: '\\draw ({x}, {y}) ++(0:0.60) arc (0:45:0.60);'
    },
    {
      name: 'Right angle',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><polyline points="10,12 10,30 28,30" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2,2"/><polyline points="10,20 20,20 20,30" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>`,
      tikzCommand: '\\draw ({x}, {y}) +(0.25, 0) -- +(0.25, 0.25) -- +(0, 0.25);'
    },
    {
      name: 'Coordinate axes',
      type: 'wire',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="6" y1="30" x2="34" y2="30" stroke="currentColor" stroke-width="2"/><polygon points="31,26 37,30 31,34" fill="currentColor"/><line x1="12" y1="35" x2="12" y2="8" stroke="currentColor" stroke-width="2"/><polygon points="8,11 12,5 16,11" fill="currentColor"/></svg>`,
      tikzCommand:
        '\\draw[->] ({x}, {y}) -- ({x2}, {y}) node[right] {$x$}; \\draw[->] ({x}, {y}) -- ({x}, {y2}) node[above] {$y$};'
    },
    {
      name: 'Grid',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 6 10 H 34 M 6 20 H 34 M 6 30 H 34 M 10 6 V 34 M 20 6 V 34 M 30 6 V 34" stroke="currentColor" stroke-width="1.4"/></svg>`,
      tikzCommand: '\\draw[step=0.5, very thin, color=gray] ({x1}, {y1}) grid ({x2}, {y2});'
    },
    {
      name: 'Cross marker',
      type: 'component',
      category: 'Shapes & geometry',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 11 11 L 29 29 M 29 11 L 11 29" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
      tikzCommand:
        '\\draw ({x}, {y}) +(-0.12,-0.12) -- +(0.12,0.12) +(-0.12,0.12) -- +(0.12,-0.12);'
    },

    // === PHYSICS & MECHANICS ===
    {
      name: 'Spring (Coil)',
      type: 'wire',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 50 24" width="40" height="20"><path d="M 2 12 L 10 12 C 11 4, 17 4, 16 12 C 15 20, 12 20, 14 12 C 16 4, 23 4, 22 12 C 21 20, 18 20, 20 12 C 22 4, 29 4, 28 12 C 27 20, 24 20, 26 12 C 28 4, 35 4, 34 12 C 33 20, 31 18, 36 12 L 48 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
      tikzCommand:
        '\\draw[decorate, decoration={coil, aspect=0.4, segment length=5pt, amplitude=4pt}] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Spring (Zigzag)',
      type: 'wire',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 50 24" width="40" height="20"><path d="M 2 12 L 9 12 L 12 5 L 17 19 L 22 5 L 27 19 L 32 5 L 37 19 L 40 12 L 48 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
      tikzCommand:
        '\\draw[decorate, decoration={zigzag, segment length=6pt, amplitude=3.5pt, pre length=4pt, post length=4pt}] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Wave',
      type: 'wire',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 50 24" width="40" height="20"><path d="M 2 12 Q 8 2, 14 12 T 26 12 T 38 12 T 48 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
      tikzCommand:
        '\\draw[decorate, decoration={snake, amplitude=3pt, segment length=10pt}] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Damper',
      type: 'wire',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 50 24" width="40" height="20"><line x1="2" y1="12" x2="18" y2="12" stroke="currentColor" stroke-width="2"/><line x1="18" y1="5" x2="18" y2="19" stroke="currentColor" stroke-width="2.2"/><path d="M 28 4 L 14 4 L 14 20 L 28 20" fill="none" stroke="currentColor" stroke-width="1.8"/><line x1="28" y1="12" x2="48" y2="12" stroke="currentColor" stroke-width="2"/></svg>`,
      tikzCommand: '\\draw[line width=0.8pt] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Wall / support',
      type: 'wire',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 50 24" width="40" height="20"><line x1="4" y1="14" x2="46" y2="14" stroke="currentColor" stroke-width="2.4"/><path d="M 8 14 L 13 6 M 15 14 L 20 6 M 22 14 L 27 6 M 29 14 L 34 6 M 36 14 L 41 6" stroke="currentColor" stroke-width="1.5"/></svg>`,
      tikzCommand: '\\draw[thick] ({x}, {y}) -- ({x2}, {y2});'
    },
    {
      name: 'Mass block',
      type: 'component',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><rect x="7" y="9" width="26" height="22" fill="none" stroke="currentColor" stroke-width="2"/><text x="20" y="24" text-anchor="middle" font-size="14" font-family="serif" font-style="italic" fill="currentColor">m</text></svg>`,
      tikzCommand: '\\draw[thick, fill=white] ({x1}, {y1}) rectangle ({x2}, {y2});'
    },
    {
      name: 'Pulley',
      type: 'component',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="22" r="11" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="20" cy="22" r="2.2" fill="currentColor"/><line x1="20" y1="6" x2="20" y2="22" stroke="currentColor" stroke-width="2"/><line x1="10" y1="6" x2="30" y2="6" stroke="currentColor" stroke-width="2.2"/></svg>`,
      tikzCommand: '\\draw[thick] ({x}, {y}) circle (0.35);'
    },
    {
      name: 'Pivot support',
      type: 'component',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><polygon points="20,10 10,27 30,27" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="20" cy="10" r="2.5" fill="currentColor"/><line x1="6" y1="27" x2="34" y2="27" stroke="currentColor" stroke-width="2"/><path d="M 9 27 L 13 33 M 16 27 L 20 33 M 23 27 L 27 33 M 30 27 L 34 33" stroke="currentColor" stroke-width="1.4"/></svg>`,
      tikzCommand: '\\draw[thick] ({x}, {y}) -- +(-0.3,-0.4) -- +(0.3,-0.4) -- cycle;'
    },
    {
      name: 'Roller support',
      type: 'component',
      category: 'Physics & mechanics',
      svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><polygon points="20,8 11,22 29,22" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="14" cy="25" r="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="26" cy="25" r="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><line x1="6" y1="28" x2="34" y2="28" stroke="currentColor" stroke-width="2"/></svg>`,
      tikzCommand: '\\draw[thick] ({x}, {y}) -- +(-0.3,-0.35) -- +(0.3,-0.35) -- cycle;'
    }
  ];

  private static registry: TikzPackage[] = [
    {
      name: 'circuitikz',
      displayName: 'CircuiTikZ',
      installed: false,
      components: [
        {
          name: 'Resistor (IEC)',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="10" y2="10" stroke="currentColor" stroke-width="2"/><rect x="10" y="4" width="30" height="12" fill="none" stroke="currentColor" stroke-width="2"/><line x1="40" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[R, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'American Resistor',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><path d="M0,10 L10,10 L13,3 L19,17 L25,3 L31,17 L37,3 L40,10 L50,10" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[R, style=american, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Capacitor (IEC)',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="22" y2="10" stroke="currentColor" stroke-width="2"/><line x1="22" y1="2" x2="22" y2="18" stroke="currentColor" stroke-width="2"/><line x1="28" y1="2" x2="28" y2="18" stroke="currentColor" stroke-width="2"/><line x1="28" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[C, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Variable Capacitor',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="22" y2="10" stroke="currentColor" stroke-width="2"/><line x1="22" y1="2" x2="22" y2="18" stroke="currentColor" stroke-width="2"/><line x1="28" y1="2" x2="28" y2="18" stroke="currentColor" stroke-width="2"/><line x1="28" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/><line x1="16" y1="16" x2="34" y2="4" stroke="currentColor" stroke-width="1.5"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[vC, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Polarized Capacitor',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="22" y2="10" stroke="currentColor" stroke-width="2"/><line x1="22" y1="2" x2="22" y2="18" stroke="currentColor" stroke-width="2"/><path d="M 28 2 Q 31 10 28 18" fill="none" stroke="currentColor" stroke-width="2"/><line x1="29" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[pC, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Inductor',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><path d="M0,10 L10,10 Q14,3 18,10 Q22,3 26,10 Q30,3 34,10 Q38,3 40,10 L50,10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[L, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Battery',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="20" y2="10" stroke="currentColor" stroke-width="2"/><line x1="20" y1="2" x2="20" y2="18" stroke="currentColor" stroke-width="2"/><line x1="24" y1="6" x2="24" y2="14" stroke="currentColor" stroke-width="3"/><line x1="28" y1="2" x2="28" y2="18" stroke="currentColor" stroke-width="2"/><line x1="32" y1="6" x2="32" y2="14" stroke="currentColor" stroke-width="3"/><line x1="32" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[battery2, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'DC Source',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="15" y2="10" stroke="currentColor" stroke-width="2"/><circle cx="25" cy="10" r="10" fill="none" stroke="currentColor" stroke-width="2"/><line x1="21" y1="10" x2="29" y2="10" stroke="currentColor" stroke-width="1.6"/><line x1="25" y1="6" x2="25" y2="14" stroke="currentColor" stroke-width="1.6"/><line x1="35" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[vsource, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'AC Source',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="15" y2="10" stroke="currentColor" stroke-width="2"/><circle cx="25" cy="10" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M 20 10 Q 22.5 5 25 10 T 30 10" fill="none" stroke="currentColor" stroke-width="2"/><line x1="35" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[vsourcesin, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Current Source',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="15" y2="10" stroke="currentColor" stroke-width="2"/><circle cx="25" cy="10" r="10" fill="none" stroke="currentColor" stroke-width="2"/><line x1="19" y1="10" x2="29" y2="10" stroke="currentColor" stroke-width="1.8"/><polygon points="27,7 32,10 27,13" fill="currentColor"/><line x1="35" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[isource, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Diode',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="20" y2="10" stroke="currentColor" stroke-width="2"/><polygon points="20,4 20,16 32,10" fill="none" stroke="currentColor" stroke-width="2"/><line x1="32" y1="4" x2="32" y2="16" stroke="currentColor" stroke-width="2"/><line x1="32" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[D, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Zener Diode',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="20" y2="10" stroke="currentColor" stroke-width="2"/><polygon points="20,4 20,16 32,10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M 29 4 L 32 4 L 32 16 L 35 16" fill="none" stroke="currentColor" stroke-width="2"/><line x1="32" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[zD, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'LED',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 24" width="40" height="20"><line x1="0" y1="14" x2="20" y2="14" stroke="currentColor" stroke-width="2"/><polygon points="20,8 20,20 32,14" fill="none" stroke="currentColor" stroke-width="2"/><line x1="32" y1="8" x2="32" y2="20" stroke="currentColor" stroke-width="2"/><line x1="32" y1="14" x2="50" y2="14" stroke="currentColor" stroke-width="2"/><path d="M 25 6 L 30 1 M 31 7 L 36 2" stroke="currentColor" stroke-width="1.5"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[leD, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Switch',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="13" x2="15" y2="13" stroke="currentColor" stroke-width="2"/><circle cx="17" cy="13" r="2.2" fill="none" stroke="currentColor" stroke-width="1.6"/><line x1="19" y1="12" x2="32" y2="5" stroke="currentColor" stroke-width="2"/><circle cx="33" cy="13" r="2.2" fill="none" stroke="currentColor" stroke-width="1.6"/><line x1="35" y1="13" x2="50" y2="13" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[nos, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Lamp',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="15" y2="10" stroke="currentColor" stroke-width="2"/><circle cx="25" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M 19 4 L 31 16 M 31 4 L 19 16" stroke="currentColor" stroke-width="1.6"/><line x1="35" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[lamp, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Voltmeter',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="15" y2="10" stroke="currentColor" stroke-width="2"/><circle cx="25" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="2"/><text x="25" y="14" text-anchor="middle" font-size="11" font-weight="bold" fill="currentColor">V</text><line x1="35" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[rmeter, t=V, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Ammeter',
          type: 'wire',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 20" width="40" height="20"><line x1="0" y1="10" x2="15" y2="10" stroke="currentColor" stroke-width="2"/><circle cx="25" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="2"/><text x="25" y="14" text-anchor="middle" font-size="11" font-weight="bold" fill="currentColor">A</text><line x1="35" y1="10" x2="50" y2="10" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) to[rmeter, t=A, l={{label}}] ({x2}, {y2});'
        },
        {
          name: 'Op-Amp',
          type: 'component',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 50 36" width="40" height="28"><polygon points="10,4 10,32 38,18" fill="none" stroke="currentColor" stroke-width="2"/><line x1="2" y1="12" x2="10" y2="12" stroke="currentColor" stroke-width="1.8"/><line x1="2" y1="24" x2="10" y2="24" stroke="currentColor" stroke-width="1.8"/><line x1="38" y1="18" x2="48" y2="18" stroke="currentColor" stroke-width="1.8"/><text x="15" y="14" font-size="9" fill="currentColor">-</text><text x="15" y="27" font-size="9" fill="currentColor">+</text></svg>`,
          tikzCommand: '\\draw ({x}, {y}) node[op amp] {{{label}}};'
        },
        {
          name: 'NPN Transistor',
          type: 'component',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 40 40" width="32" height="32"><circle cx="20" cy="20" r="13" fill="none" stroke="currentColor" stroke-width="1.6"/><line x1="4" y1="20" x2="16" y2="20" stroke="currentColor" stroke-width="2"/><line x1="16" y1="11" x2="16" y2="29" stroke="currentColor" stroke-width="2.5"/><line x1="16" y1="15" x2="28" y2="8" stroke="currentColor" stroke-width="2"/><line x1="16" y1="25" x2="28" y2="32" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) node[npn] {{{label}}};'
        },
        {
          name: 'MOSFET',
          type: 'component',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 40 40" width="32" height="32"><line x1="4" y1="28" x2="14" y2="28" stroke="currentColor" stroke-width="2"/><line x1="14" y1="12" x2="14" y2="28" stroke="currentColor" stroke-width="2"/><line x1="18" y1="11" x2="18" y2="29" stroke="currentColor" stroke-width="2.2"/><path d="M 18 14 H 28 V 4 M 18 26 H 28 V 36" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) node[nmos] {{{label}}};'
        },
        {
          name: 'Ground',
          type: 'component',
          category: 'Circuits',
          svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="20" y1="5" x2="20" y2="25" stroke="currentColor" stroke-width="2"/><line x1="10" y1="25" x2="30" y2="25" stroke="currentColor" stroke-width="2"/><line x1="13" y1="29" x2="27" y2="29" stroke="currentColor" stroke-width="2"/><line x1="17" y1="33" x2="23" y2="33" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\draw ({x}, {y}) node[ground] {{{label}}};'
        }
      ]
    },
    {
      name: 'tikz-logic',
      displayName: 'Logic Gates',
      installed: false,
      components: [
        {
          name: 'AND Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M5,5 L20,5 A10,10 0 0 1 30,15 A10,10 0 0 1 20,25 L5,25 Z" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="10" x2="5" y2="10" stroke="currentColor" stroke-width="2"/><line x1="0" y1="20" x2="5" y2="20" stroke="currentColor" stroke-width="2"/><line x1="30" y1="15" x2="45" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[and gate US, draw, logic gate inputs=nn] at ({x}, {y}) {{label}};'
        },
        {
          name: 'NAND Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M5,5 L20,5 A10,10 0 0 1 30,15 A10,10 0 0 1 20,25 L5,25 Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="33" cy="15" r="3" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="10" x2="5" y2="10" stroke="currentColor" stroke-width="2"/><line x1="0" y1="20" x2="5" y2="20" stroke="currentColor" stroke-width="2"/><line x1="36" y1="15" x2="47" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[nand gate US, draw, logic gate inputs=nn] at ({x}, {y}) {{label}};'
        },
        {
          name: 'OR Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M5,5 Q15,15 5,25 Q18,25 30,15 Q18,5 5,5 Z" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="10" x2="7" y2="10" stroke="currentColor" stroke-width="2"/><line x1="0" y1="20" x2="7" y2="20" stroke="currentColor" stroke-width="2"/><line x1="30" y1="15" x2="45" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[or gate US, draw, logic gate inputs=nn] at ({x}, {y}) {{label}};'
        },
        {
          name: 'NOR Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M5,5 Q15,15 5,25 Q18,25 30,15 Q18,5 5,5 Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="33" cy="15" r="3" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="10" x2="7" y2="10" stroke="currentColor" stroke-width="2"/><line x1="0" y1="20" x2="7" y2="20" stroke="currentColor" stroke-width="2"/><line x1="36" y1="15" x2="47" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[nor gate US, draw, logic gate inputs=nn] at ({x}, {y}) {{label}};'
        },
        {
          name: 'XOR Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M4,5 Q13,15 4,25" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9,5 Q18,15 9,25 Q22,25 34,15 Q22,5 9,5 Z" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="10" x2="7" y2="10" stroke="currentColor" stroke-width="2"/><line x1="0" y1="20" x2="7" y2="20" stroke="currentColor" stroke-width="2"/><line x1="34" y1="15" x2="47" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[xor gate US, draw, logic gate inputs=nn] at ({x}, {y}) {{label}};'
        },
        {
          name: 'XNOR Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M3,5 Q12,15 3,25" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8,5 Q17,15 8,25 Q21,25 31,15 Q21,5 8,5 Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="34" cy="15" r="3" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="10" x2="6" y2="10" stroke="currentColor" stroke-width="2"/><line x1="0" y1="20" x2="6" y2="20" stroke="currentColor" stroke-width="2"/><line x1="37" y1="15" x2="48" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[xnor gate US, draw, logic gate inputs=nn] at ({x}, {y}) {{label}};'
        },
        {
          name: 'NOT Gate',
          type: 'component',
          category: 'Logic',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><polygon points="10,5 30,15 10,25" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="34" cy="15" r="3" fill="none" stroke="currentColor" stroke-width="2"/><line x1="0" y1="15" x2="10" y2="15" stroke="currentColor" stroke-width="2"/><line x1="37" y1="15" x2="47" y2="15" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[not gate US, draw] at ({x}, {y}) {{label}};'
        }
      ]
    },
    {
      name: 'tikz-flowchart',
      displayName: 'Flowcharts',
      installed: false,
      components: [
        {
          name: 'Start/End',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><rect x="5" y="5" width="40" height="20" rx="10" ry="10" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[draw, rounded corners=10pt] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Process',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><rect x="5" y="5" width="40" height="20" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand:
            '\\node[draw, minimum width=1.5cm, minimum height=0.8cm] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Decision',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><polygon points="25,3 45,15 25,27 5,15" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[draw, diamond, aspect=1.5] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Input/Output',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><polygon points="10,5 45,5 40,25 5,25" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand:
            '\\node[draw, trapezium, trapezium left angle=70, trapezium right angle=110] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Database',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><ellipse cx="20" cy="10" rx="12" ry="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M 8 10 V 30 A 12 4 0 0 0 32 30 V 10" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand:
            '\\node[cylinder, shape border rotate=90, draw, aspect=0.25] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Cloud',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 50 30" width="40" height="25"><path d="M 14 23 H 36 A 6 6 0 0 0 36 11 A 9 9 0 0 0 19 8 A 7 7 0 0 0 14 23 Z" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[cloud, draw, aspect=2] at ({x}, {y}) {{label}};'
        },
        {
          name: 'State circle',
          type: 'component',
          category: 'Flowcharts',
          svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[circle, draw, minimum size=0.8cm] at ({x}, {y}) {{label}};'
        }
      ]
    },
    {
      name: 'tikz-automata',
      displayName: 'Automata & graphs',
      installed: false,
      components: [
        {
          name: 'State',
          type: 'component',
          category: 'Automata & graphs',
          svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" stroke-width="2"/><text x="20" y="24" text-anchor="middle" font-size="11" font-family="serif" font-style="italic" fill="currentColor">q</text></svg>`,
          tikzCommand: '\\node[state] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Initial state',
          type: 'component',
          category: 'Automata & graphs',
          svgMarkup: `<svg viewBox="0 0 48 40" width="36" height="30"><line x1="2" y1="20" x2="12" y2="20" stroke="currentColor" stroke-width="2"/><polygon points="10,16 17,20 10,24" fill="currentColor"/><circle cx="29" cy="20" r="11" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
          tikzCommand: '\\node[state, initial] at ({x}, {y}) {{label}};'
        },
        {
          name: 'Accepting state',
          type: 'component',
          category: 'Automata & graphs',
          svgMarkup: `<svg viewBox="0 0 40 40" width="30" height="30"><circle cx="20" cy="20" r="13" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="20" cy="20" r="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
          tikzCommand: '\\node[state, accepting] at ({x}, {y}) {{label}};'
        }
      ]
    }
  ];

  public static getCoreComponents(): ComponentTemplate[] {
    return [...this.corePackages];
  }

  public static getAllTemplates(): ComponentTemplate[] {
    return [...this.corePackages, ...this.registry.flatMap(p => p.components)];
  }

  public static getWireSvgMarkup(style: LineStyleType = 'solid'): string {
    switch (style) {
      case 'dashed':
        return `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" stroke-width="2.5" stroke-dasharray="4,3" /><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`;
      case 'dotted':
        return `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" stroke-width="2.5" stroke-dasharray="2,3" /><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`;
      case 'dashdotted':
        return `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" stroke-width="2.5" stroke-dasharray="5,3,1.5,3" /><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`;
      case 'double':
        return `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="18" x2="35" y2="18" stroke="currentColor" stroke-width="1.6" /><line x1="5" y1="22" x2="35" y2="22" stroke="currentColor" stroke-width="1.6" /><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`;
      case 'crossed':
        return `<svg viewBox="0 0 40 40" width="30" height="30"><path d="M 8 16 L 14 24 M 14 16 L 8 24 M 17 16 L 23 24 M 23 16 L 17 24 M 26 16 L 32 24 M 32 16 L 26 24" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`;
      case 'solid':
      default:
        return `<svg viewBox="0 0 40 40" width="30" height="30"><line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" stroke-width="2.5" /><circle cx="5" cy="20" r="3" fill="currentColor"/><circle cx="35" cy="20" r="3" fill="currentColor"/></svg>`;
    }
  }

  public static getWireTikzCommand(style: LineStyleType = 'solid'): string {
    switch (style) {
      case 'dashed':
        return '\\draw[line width=0.8pt, dashed] ({x}, {y}) -- ({x2}, {y2});';
      case 'dotted':
        return '\\draw[line width=0.8pt, dotted] ({x}, {y}) -- ({x2}, {y2});';
      case 'dashdotted':
        return '\\draw[line width=0.8pt, dashdotted] ({x}, {y}) -- ({x2}, {y2});';
      case 'double':
        return '\\draw[line width=0.8pt, double, double distance=1.5pt] ({x}, {y}) -- ({x2}, {y2});';
      case 'crossed':
        return '\\draw[decorate, decoration={crosses, segment length=6pt}, thick] ({x}, {y}) -- ({x2}, {y2});';
      case 'solid':
      default:
        return '\\draw[line width=0.8pt] ({x}, {y}) -- ({x2}, {y2});';
    }
  }

  public static getRegistry(): TikzPackage[] {
    return this.registry;
  }

  public static async installPackage(packageName: string): Promise<boolean> {
    const pkg = this.registry.find(p => p.name === packageName);
    if (!pkg) return false;
    pkg.installed = true;
    return true;
  }

  public static async uninstallPackage(packageName: string): Promise<boolean> {
    const pkg = this.registry.find(p => p.name === packageName);
    if (!pkg) return false;
    pkg.installed = false;
    return true;
  }

  public static resetRegistryState(): void {
    for (const pkg of this.registry) {
      pkg.installed = false;
    }
  }
}
