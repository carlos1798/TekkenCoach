import { useLayoutEffect, type RefObject } from 'react';

const LEVELS = 3;

/**
 * Tab names change width with the language, so fixed breakpoints cannot tell when they stop fitting.
 * Raises `data-fit` on the topbar (1: tools show icons only, 2: tabs drop their icons,
 * 3: the logo drops its name) until they do. Phones scroll the tabs instead.
 */
export function useTopbarFit(topbar: RefObject<HTMLElement | null>, language: string) {
  useLayoutEffect(() => {
    const bar = topbar.current;
    const nav = bar?.querySelector('nav');
    if (!bar || !nav) return;
    let live = true;
    const fit = () => {
      if (!live) return;
      for (let level = 0; level <= LEVELS; level++) {
        bar.dataset.fit = String(level);
        if (nav.scrollWidth <= nav.clientWidth + 1) break;
      }
    };
    fit();
    void document.fonts?.ready.then(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(bar);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [topbar, language]);
}
