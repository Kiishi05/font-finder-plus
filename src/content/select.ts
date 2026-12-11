// Drag to select an area of the page (Identify, from the side panel). Returns
// the rectangle in page pixels; the side panel then takes the screenshot.

export function selectArea(): Promise<{ x: number; y: number; w: number; h: number; dpr: number } | null> {
  // While selecting, the page's own clicks are not followed. The dimmed screen and the
  // box are drawn on one canvas in its own layer, at most once a frame, so dragging
  // never makes the page itself repaint.
  return new Promise((resolve) => {
    const dpr = devicePixelRatio || 1;
    const layer = document.createElement('canvas');
    layer.id = 'ffp-select';
    layer.style.cssText = 'all: initial; position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; z-index: 2147483647; cursor: crosshair; will-change: transform; touch-action: none;';
    const size = () => {
      layer.width = Math.round(innerWidth * dpr);
      layer.height = Math.round(innerHeight * dpr);
    };
    size();
    const ctx = layer.getContext('2d')!;
    const tip = document.createElement('div');
    tip.textContent = 'Drag over the text whose font you want to find. Esc or right-click to cancel.';
    tip.style.cssText = 'all: initial; position: fixed; left: 50%; top: 16px; transform: translateX(-50%); z-index: 2147483647; padding: 8px 12px; border-radius: 10px; background: #111; color: #fff; font: 13px system-ui, sans-serif; pointer-events: none;';
    document.documentElement.append(layer, tip);
    let start: { x: number; y: number } | null = null;
    let end = { x: 0, y: 0 };
    let frame = 0;
    const rect = () => (start ? { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) } : null);
    const draw = () => {
      frame = 0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, 0, innerWidth, innerHeight);
      const r = rect();
      if (!r) return;
      ctx.clearRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = 'rgba(25,192,90,0.12)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = '#19C05A';
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    draw();
    const onResize = () => {
      size();
      draw();
    };
    addEventListener('resize', onResize);
    const done = (r: { x: number; y: number; w: number; h: number } | null) => {
      if (frame) cancelAnimationFrame(frame);
      layer.remove();
      tip.remove();
      removeEventListener('keydown', onKey, true);
      removeEventListener('resize', onResize);
      // Let the page repaint without the overlay before the screenshot (at most 120ms;
      // repaints pause in tabs you cannot see).
      afterPaint(() => resolve(r ? { ...r, dpr: devicePixelRatio } : null));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Esc only cancels the selection: the inspector must not see it (it would turn off).
        e.preventDefault();
        e.stopImmediatePropagation();
        done(null);
      }
    };
    addEventListener('keydown', onKey, true);
    layer.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      done(null);
    });
    layer.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      layer.setPointerCapture?.(e.pointerId);
      start = { x: e.clientX, y: e.clientY };
      end = { ...start };
      tip.remove();
      later();
    });
    layer.addEventListener('pointermove', (e) => {
      if (!start) return;
      end = { x: e.clientX, y: e.clientY };
      later();
    });
    layer.addEventListener('pointerup', (e) => {
      if (!start) return;
      end = { x: Math.max(0, Math.min(innerWidth, e.clientX)), y: Math.max(0, Math.min(innerHeight, e.clientY)) };
      const r = rect()!;
      done(r.w > 8 && r.h > 8 ? r : null);
    });
  });
}

/** Where an image is on the page (for "Identify the font in this image" when the file cannot be downloaded). */
export function imageRect(src: string): { x: number; y: number; w: number; h: number; dpr: number } | null {
  const img = [...document.images].find((i) => i.currentSrc === src || i.src === src);
  if (!img) return null;
  img.scrollIntoView({ block: 'center', inline: 'center' });
  const r = img.getBoundingClientRect();
  const x = Math.max(0, r.left);
  const y = Math.max(0, r.top);
  return { x, y, w: Math.min(innerWidth, r.right) - x, h: Math.min(innerHeight, r.bottom) - y, dpr: devicePixelRatio };
}

export function afterPaint(fn: () => void) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(() => requestAnimationFrame(go));
  setTimeout(go, 120);
}
