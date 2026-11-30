import { Alert02Icon } from '../../shared/icons';
import { useMissing } from '../lib/missing';
import { Icon } from './Icon';
import { languageSample } from '../lib/samples';
import type { TesterState } from './Tester';

/** Says in words when the preview text has characters the font lacks (they show as boxes). */
export function MissingNote({ css, text, ready, tester, name, style }: { css: string; text: string; ready: boolean; tester: TesterState; name: string; style?: React.CSSProperties }) {
  const missing = useMissing(css, text, ready && tester.mode !== 'names');
  if (!missing.length) return null;
  const n = missing.length;
  const boxes = n === 1 ? '1 letter appears as a box' : `${n} letters appear as boxes`;
  const msg =
    tester.mode === 'language'
      ? `${name} can't show ${languageSample(tester.lang).label}. ${boxes}.`
      : `${name} can't show some letters you typed. ${boxes}.`;
  return (
    <div className="missing" style={style} role="note">
      <Icon icon={Alert02Icon} size={16} />
      <span>{msg}</span>
    </div>
  );
}
