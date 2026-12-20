'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const SLIDE_MS = 300;

// A right-hand side panel that slides in and out smoothly, and can be made
// wider or narrower by dragging its left edge. The chosen width is
// remembered. It reports how much room it takes (`onSize`) so the calendar can
// make space instead of being covered: a column on the right on wider screens,
// a draggable bottom sheet on phones.
export default function SlideIn({
  open,
  label,
  storageKey,
  defaultWidth,
  minWidth,
  onSize,
  children,
}: {
  open: boolean;
  label: string;
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  // Pixels taken from the right (wide screens) and from the bottom (phones);
  // both 0 while closed.
  onSize?: (key: string, right: number, bottom: number) => void;
  children: React.ReactNode;
}) {
  // The panel stays on screen while it slides away (`leaving`), and `shown`
  // drives the slide itself.
  const [prevOpen, setPrevOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  const [shown, setShown] = useState(false);
  // The panel renders nothing until first opened (after load), so reading the
  // remembered width here can't disagree with the server's HTML.
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(typeof window === 'undefined' ? 0 : localStorage.getItem(`panel-width:${storageKey}`));
      return saved >= minWidth ? saved : defaultWidth;
    } catch {
      return defaultWidth;
    }
  });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef(false);
  // Phone bottom sheet height, as a percentage of the screen height.
  const [sheetVh, setSheetVh] = useState(55);
  const sheetDragRef = useRef(false);

  if (open !== prevOpen) {
    setPrevOpen(open);
    setLeaving(!open);
  }
  const mounted = open || leaving;

  useEffect(() => {
    // Wait a frame so the browser first paints the panel off-screen, then slide.
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(open)));
    const done = open ? null : setTimeout(() => setLeaving(false), SLIDE_MS);
    return () => {
      cancelAnimationFrame(raf);
      if (done) clearTimeout(done);
    };
  }, [open]);

  useEffect(() => {
    if (!onSize) return;
    const report = () => {
      if (!open) return onSize(storageKey, 0, 0);
      if (window.innerWidth >= 640) onSize(storageKey, width, 0);
      else onSize(storageKey, 0, Math.round((sheetVh / 100) * window.innerHeight));
    };
    report();
    window.addEventListener('resize', report);
    return () => window.removeEventListener('resize', report);
  }, [open, width, sheetVh, onSize, storageKey]);

  const clamp = useCallback(
    (w: number) => Math.round(Math.min(Math.max(w, minWidth), Math.max(minWidth, window.innerWidth - 120))),
    [minWidth]
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = true;
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setWidth(clamp(window.innerWidth - e.clientX));
  };
  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = false;
    setDragging(false);
    try {
      localStorage.setItem(`panel-width:${storageKey}`, String(width));
    } catch {
      /* ignore */
    }
  };

  const onSheetMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sheetDragRef.current) return;
    const vh = ((window.innerHeight - e.clientY) / window.innerHeight) * 100;
    setSheetVh(Math.round(Math.min(85, Math.max(30, vh))));
  };

  if (!mounted) return null;

  return (
    <aside
      aria-label={label}
      style={{ ['--panel-w' as string]: `${width}px`, ['--sheet-h' as string]: `${sheetVh}dvh`, transitionDuration: `${SLIDE_MS}ms` } as React.CSSProperties}
      className={[
        'fixed right-0 top-14 bottom-0 z-40 flex w-full flex-col border-l max-sm:top-auto max-sm:h-[var(--sheet-h)] max-sm:rounded-t-2xl border-t-2 border-gray-200 border-t-blue-600 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900',
        'sm:w-[var(--panel-w)] sm:max-w-[calc(100vw-120px)]',
        'transition-transform ease-out motion-reduce:transition-none',
        shown ? 'translate-x-0 translate-y-0' : 'max-sm:translate-y-full sm:translate-x-full',
      ].join(' ')}
    >
      {/* Drag this edge to resize. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${label}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={[
          'absolute -left-1 top-0 bottom-0 z-10 hidden w-2 cursor-col-resize touch-none sm:block',
          dragging ? 'bg-blue-600/30' : 'hover:bg-blue-600/20',
        ].join(' ')}
      />
      {/* Phones: drag this handle up or down to resize the sheet. */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Resize ${label}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          sheetDragRef.current = true;
        }}
        onPointerMove={onSheetMove}
        onPointerUp={() => { sheetDragRef.current = false; }}
        onPointerCancel={() => { sheetDragRef.current = false; }}
        className="flex h-5 shrink-0 cursor-row-resize touch-none items-center justify-center sm:hidden"
      >
        <span className="h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-600" />
      </div>
      <div className={['flex min-h-0 flex-1 flex-col', dragging ? 'select-none' : ''].join(' ')}>{children}</div>
    </aside>
  );
}
