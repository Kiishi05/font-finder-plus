import { useEffect, useState } from 'react';

/**
 * Design variants for review. Set with <html data-svar="b">; A is the default.
 * Only for comparing designs: the one not chosen is removed.
 */
export function useSvar(): 'a' | 'b' | 'c' {
  const get = () => { const v = document.documentElement.dataset.svar; return v === 'b' || v === 'c' ? v : 'a'; };
  const [v, setV] = useState<'a' | 'b' | 'c'>(get);
  useEffect(() => {
    const mo = new MutationObserver(() => setV(get()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-svar'] });
    return () => mo.disconnect();
  }, []);
  return v;
}
