import { useState } from 'react';
import { Copy01Icon } from '../../../shared/icons';
import type { FaceFile } from '../../../shared/types';
import { CopyButton } from './CopyButton';

const FORMAT: Record<string, string> = { woff2: 'WOFF2', woff: 'WOFF', truetype: 'TTF', ttf: 'TTF', opentype: 'OTF', otf: 'OTF' };

function parts(url: string): { host: string; file: string } {
  if (url.startsWith('data:')) return { host: 'Inside the CSS (data URL)', file: '' };
  try {
    const u = new URL(url);
    return { host: u.host, file: decodeURIComponent(u.pathname.split('/').pop() || u.pathname) };
  } catch {
    return { host: '', file: url };
  }
}

/** The files a font loads from (with a URL). */
export function fileCount(files: FaceFile[]): number {
  return files.filter((f) => f.url).length;
}

/** Which alphabet a file covers, from its unicode-range (Google Fonts splits families this way). */
function rangeLabel(r: string | null): string | null {
  if (!r) return null;
  const R = r.toUpperCase();
  if (/U\+1EA0|U\+0102-0103|U\+01A0/.test(R)) return 'Vietnamese';
  if (/U\+0460|U\+1C80|U\+A640/.test(R)) return 'Cyrillic extended';
  if (/U\+0301|U\+0400|U\+0490/.test(R)) return 'Cyrillic';
  if (/U\+1F00/.test(R)) return 'Greek extended';
  if (/U\+0370|U\+0384/.test(R)) return 'Greek';
  if (/U\+0100-02BA|U\+0100-024F|U\+0259/.test(R)) return 'Latin extended';
  if (/U\+0000-00FF/.test(R)) return 'Latin';
  return null;
}

/** The end of a long file name, so the part that differs shows. */
function shortName(file: string): string {
  return file.length > 26 ? `…${file.slice(-18)}` : file;
}

/** Every file this font loads from, each with a copy button. Sits in the Files card under "For developers". */
export function FilesCard({ files, toast }: { files: FaceFile[]; toast: (m: string) => void }) {
  const [all, setAll] = useState(false);
  const withUrl = files.filter((f) => f.url);
  if (!withUrl.length) return null;
  const shown = all ? withUrl : withUrl.slice(0, 6);
  return (
    <div className="devrows dfiles">
      <p className="sub devintro">The font files this page downloads. Copy a file's link to open it in a new tab and download it, or to use it in your own CSS <code>@font-face</code>.</p>
      {shown.map((f, i) => {
        const p = parts(f.url!);
        const weight = String(f.weight).trim().replace(/\s+/, '–');
        const title = [`Weight ${weight}`, f.style !== 'normal' ? 'italic' : null, rangeLabel(f.unicodeRange)].filter(Boolean).join(' · ');
        const meta = [f.format ? FORMAT[f.format.toLowerCase()] ?? f.format : null, p.host || null, f.status === 'error' ? 'Failed to load' : null].filter(Boolean).join(' · ');
        return (
          <div key={`${f.url}-${i}`} className="devrow">
            <div className="dvk dvfile"><b>{title}</b><span title={p.file || f.url!}>{meta}{p.file ? ` · ${shortName(p.file)}` : ''}</span></div>
            <CopyButton className="iconbtn sm" icon={Copy01Icon} iconSize={16} ariaLabel="Copy file link" tip="Copy link" text={f.url!} onFail={() => toast('Could not copy the link')} />
          </div>
        );
      })}
      {withUrl.length > 6 && <button className="btn wide dshowall" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${withUrl.length} files`}</button>}
    </div>
  );
}
