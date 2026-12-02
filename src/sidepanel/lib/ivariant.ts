import { useEffect, useState } from 'react';

/**
 * Design variants for review (Image v2 results). Set with <html data-ivar="b">; A is the default.
 * Only for comparing designs: the one not chosen is removed.
 */
export function useIvar(): 'a' | 'b' {
  const get = () => (document.documentElement.dataset.ivar === 'b' ? 'b' : 'a');
  const [v, setV] = useState<'a' | 'b'>(get);
  useEffect(() => {
    const mo = new MutationObserver(() => setV(get()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ivar'] });
    return () => mo.disconnect();
  }, []);
  return v;
}
