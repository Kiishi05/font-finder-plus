import { useEffect, useState } from 'react';
import type { FaceFile } from '../../shared/types';
import { aliasFor, loadPreviewFamily, previewFaces } from './fonts';

export interface PreviewSource {
  family: string;
  kind: 'web' | 'local' | 'generic';
  genericName?: string;
  files: FaceFile[];
}

/** CSS font-family the panel should use to draw this font, loading it if needed. */
export function usePreviewFamily(src: PreviewSource | null, tabId: number | null): { css: string; ready: boolean; failed: boolean } {
  const [state, setState] = useState<{ css: string; ready: boolean; failed: boolean }>(() => initial(src));
  const filesKey = src ? src.files.map((f) => f.url).join('|') : '';

  useEffect(() => {
    if (!src) return;
    const init = initial(src);
    setState(init);
    if (src.kind !== 'web') return;
    const faces = previewFaces(src.files);
    if (!faces.length) {
      setState({ css: init.css, ready: true, failed: true });
      return;
    }
    const alias = aliasFor(faces.map((f) => f.url).join('|'));
    let cancelled = false;
    loadPreviewFamily(alias, faces, tabId).then((ok) => {
      if (cancelled) return;
      // After the real font, NotDef draws boxes for missing characters, so a
      // preview never borrows letters from another font.
      setState({ css: ok ? `"${alias}", "FFP NotDef"` : init.css, ready: true, failed: !ok });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src?.family, src?.kind, filesKey, tabId]);

  return state;
}

// Apple's system fonts can't be called by name in a web page, only by these keywords.
const SYSTEM_CSS: Record<string, string> = {
  'san francisco': 'system-ui, -apple-system',
  'sf pro': 'system-ui, -apple-system',
  'sf pro text': 'system-ui, -apple-system',
  'sf pro display': 'system-ui, -apple-system',
  'sf pro rounded': 'ui-rounded, system-ui',
  'sf compact': 'system-ui, -apple-system',
  'sf mono': 'ui-monospace, monospace',
  'new york': 'ui-serif, serif',
};

function fallback(src: PreviewSource): string {
  return src.genericName && src.genericName !== 'browser default' ? src.genericName : 'system-ui';
}

function initial(src: PreviewSource | null): { css: string; ready: boolean; failed: boolean } {
  if (!src) return { css: 'inherit', ready: false, failed: false };
  if (src.kind === 'generic') return { css: src.genericName && src.genericName !== 'browser default' ? src.genericName : 'serif', ready: true, failed: false };
  const sys = SYSTEM_CSS[src.family.trim().toLowerCase()];
  if (src.kind === 'local' && sys) return { css: sys, ready: true, failed: false };
  if (src.kind === 'local') return { css: `"${src.family}", ${fallback(src)}`, ready: true, failed: false };
  return { css: `${fallback(src)}`, ready: false, failed: false };
}
