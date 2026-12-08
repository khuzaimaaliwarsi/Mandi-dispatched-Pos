import { useEffect, useRef, useState } from 'react';

export function HorizontalScrollDock() {
  const trackRef = useRef(null);
  const activeScrollRef = useRef(null);
  const hoveredScrollRef = useRef(null);
  const [dockState, setDockState] = useState({
    visible: false,
    left: 0,
    width: 0,
    innerWidth: 0,
    label: 'Scroll table horizontally',
  });

  useEffect(() => {
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const modalOpen = Boolean(document.querySelector('[role="dialog"]'));
      if (modalOpen) {
        activeScrollRef.current = null;
        setDockState((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const headerEl = document.querySelector('header');
      const topBound = headerEl ? Math.max(0, headerEl.getBoundingClientRect().bottom) : 0;
      const bottomBound = window.innerHeight;

      const candidates = [...document.querySelectorAll('[data-scroll-container="true"]')].filter(
        (el) => {
          const rect = el.getBoundingClientRect();
          return (
            el.clientWidth > 0 &&
            el.scrollWidth > el.clientWidth + 2 &&
            rect.bottom > topBound + 12 &&
            rect.top < bottomBound - 25
          );
        }
      );

      const chosen = candidates.includes(hoveredScrollRef.current)
        ? hoveredScrollRef.current
        : candidates.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            const visB = Math.min(rb.bottom, bottomBound) - Math.max(rb.top, topBound);
            const visA = Math.min(ra.bottom, bottomBound) - Math.max(ra.top, topBound);
            return visB - visA;
          })[0];

      if (!chosen) {
        activeScrollRef.current = null;
        setDockState((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const rect = chosen.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const width = Math.min(window.innerWidth - left, rect.width);
      if (width < 80) return;

      activeScrollRef.current = chosen;
      const trackWidth = trackRef.current?.clientWidth || width;
      const innerWidth = trackWidth + (chosen.scrollWidth - chosen.clientWidth);
      const label = chosen.dataset.scrollLabel
        ? `Scroll ${chosen.dataset.scrollLabel} horizontally`
        : 'Scroll table horizontally';

      setDockState({ visible: true, left, width, innerWidth, label });

      if (trackRef.current && Math.abs(trackRef.current.scrollLeft - chosen.scrollLeft) > 1) {
        trackRef.current.scrollLeft = chosen.scrollLeft;
      }
    };

    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(measure);
    };

    const onDocScroll = (e) => {
      if (e.target === activeScrollRef.current && trackRef.current) {
        if (Math.abs(trackRef.current.scrollLeft - e.target.scrollLeft) > 1) {
          trackRef.current.scrollLeft = e.target.scrollLeft;
        }
      } else {
        schedule();
      }
    };

    const onPointerOver = (e) => {
      const target = e.target?.closest?.('[data-scroll-container="true"]');
      if (target && target !== hoveredScrollRef.current) {
        hoveredScrollRef.current = target;
        schedule();
      }
    };

    document.addEventListener('scroll', onDocScroll, true);
    document.addEventListener('pointerover', onPointerOver);
    window.addEventListener('resize', schedule);

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    schedule();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('scroll', onDocScroll, true);
      document.removeEventListener('pointerover', onPointerOver);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
    };
  }, []);

  const handleTrackScroll = () => {
    if (
      activeScrollRef.current &&
      trackRef.current &&
      Math.abs(activeScrollRef.current.scrollLeft - trackRef.current.scrollLeft) > 1
    ) {
      activeScrollRef.current.scrollLeft = trackRef.current.scrollLeft;
    }
  };

  if (!dockState.visible) return null;

  return (
    <div
      className="fixed bottom-0 z-20 bg-[var(--erp-surface)]/95 border-t border-[var(--erp-border)] px-3 py-1.5 shadow-[0_-2px_8px_rgba(23,43,64,0.06)] no-print"
      style={{ left: `${dockState.left}px`, width: `${dockState.width}px` }}
    >
      <div className="flex items-center gap-3">
        <span className="text-[10.5px] font-medium text-[var(--erp-muted)] whitespace-nowrap shrink-0">
          {dockState.label}
        </span>
        <div
          ref={trackRef}
          tabIndex={0}
          aria-label={dockState.label}
          onScroll={handleTrackScroll}
          className="flex-1 overflow-x-auto overflow-y-hidden h-3.5 focus-visible:outline-2 focus-visible:outline-[var(--erp-primary)] rounded"
        >
          <div style={{ width: `${dockState.innerWidth}px`, height: '1px' }} />
        </div>
      </div>
    </div>
  );
}
