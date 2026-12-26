/**
 * enables smooth mouse-wheel horizontal scrolling for display math equations
 * (including tagged equations) across main and popout windows.
 */

import LatexReferencer from 'main';
import { registerWindowTracker } from 'utils/cm-utils';

export function setupEquationScrollFix(plugin: LatexReferencer): () => void {
  return registerWindowTracker(plugin, win => {
    const doc = win.document;

    const handleWheel = (ev: WheelEvent): void => {
      if (ev.deltaY === 0 || ev.deltaX !== 0) return;

      const target = ev.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;

      const mathBlock = target.closest<HTMLElement>(
        'mjx-container[display="true"], .math.math-block'
      );
      if (!mathBlock) return;

      if (mathBlock.scrollWidth > mathBlock.clientWidth) {
        mathBlock.scrollLeft += ev.deltaY;
        ev.preventDefault();
        ev.stopPropagation();
      }
    };

    doc.addEventListener('wheel', handleWheel, { capture: true, passive: false });
    return () => {
      doc.removeEventListener('wheel', handleWheel, { capture: true });
    };
  });
}
