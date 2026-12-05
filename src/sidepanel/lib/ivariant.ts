import { useEffect, useState } from 'react';

/**
 * Design variants for review. Set with <html data-{name}="b"> (or "c"); A is the default.
 * Only for comparing designs: the ones not chosen are removed.
 */
export function useVariant(name: string): 'a' | 'b' | 'c' {
  const get = () => { const v = document.documentElement.getAttribute(`data-${name}`); return v === 'b' || v === 'c' ? v : 'a'; };
  const [v, setV] = useState<'a' | 'b' | 'c'>(get);
  useEffect(() => {
    const mo = new MutationObserver(() => setV(get()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: [`data-${name}`] });
    return () => mo.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
  return v;
}
