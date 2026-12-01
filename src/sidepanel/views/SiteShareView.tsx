import { useEffect, useMemo, useRef, useState } from 'react';
import { CLASS_LABEL, licenseBadge } from '../../shared/catalog';
import { ArrowLeft01Icon, Copy01Icon, Download01Icon, PlusSignIcon, Share08Icon, Tick02Icon } from '../../shared/icons';
import { SecLabel } from '../components/Block';
import type { PageFontUsage } from '../../shared/types';
import { Icon } from '../components/Icon';
import { SIZES, canvasBlob, downloadBlob, drawSiteCard, fontCssForUsage, slug, type CardSize } from '../lib/cards';
import { usePageScan, type TabState } from '../lib/hooks';

const ROLE: Record<string, string> = { heading: 'Headings', body: 'Body text', button: 'Buttons', link: 'Links', nav: 'Navigation', code: 'Code', caption: 'Captions' };

function label(f: PageFontUsage): string {
  const role = Object.entries(f.roles).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0];
  const lic = f.catalogFamily ? 'Free on Google Fonts' : licenseBadge(f.licenseType).text;
  return [role ? ROLE[role] : null, CLASS_LABEL[f.classification], lic].filter(Boolean).join(' · ').toUpperCase();
}

/** Share card: "Fonts used on [site]". */
export function SiteShareView({ tab, onBack, toast }: { tab: TabState; onBack: () => void; toast: (m: string) => void }) {
  const { scan } = usePageScan(tab.tabId, !!tab.ping, tab.ping?.url, tab.fontsVersion);
  const fonts = useMemo(() => (scan?.fonts ?? []).filter((f) => f.kind !== 'generic'), [scan]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [size, setSize] = useState<CardSize>('landscape');
  // The card is the panel's opposite: a dark card on the light panel, a light card on the dark one.
  const theme = usePanelDark() ? 'light' : 'dark';
  const [cardOpen, setCardOpen] = useState(true);
  const [fontsOpen, setFontsOpen] = useState(true);
  const [sizeOpen, setSizeOpen] = useState(true);
  const [watermark, setWatermark] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const picked = chosen ?? fonts.slice(0, 3).map((f) => f.key);

  useEffect(() => {
    if (!scan || !canvas.current) return;
    let off = false;
    (async () => {
      const list = picked.map((k) => fonts.find((f) => f.key === k)).filter((f): f is PageFontUsage => !!f);
      const site = await Promise.all(list.map(async (f) => ({ name: f.displayName || f.family, css: await fontCssForUsage(f, tab.tabId), weight: f.sample.fontWeight || '400', style: f.sample.fontStyle || 'normal', label: label(f) })));
      if (!off && canvas.current) await drawSiteCard(canvas.current, { size, theme, host: scan.host, fonts: site, watermark });
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan, picked.join('|'), size, theme, watermark]);

  const toggle = (k: string) => {
    const cur = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k];
    setChosen(cur.slice(0, 4));
  };
  const file = `fonts-used-on-${slug(scan?.host ?? 'site')}-${size}.png`;

  const download = async () => { if (canvas.current) downloadBlob(await canvasBlob(canvas.current), file); };
  const copyImage = async () => {
    if (!canvas.current) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvasBlob(canvas.current) })]);
      toast('Copied the image');
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast('Copy blocked. Use Download');
    }
  };

  return (
    <>
      <div className="subtop shtop">
        <button className="backbtn" aria-label="Back" onClick={onBack}><Icon icon={ArrowLeft01Icon} size={18} /></button>
        <span className="crumb"><span>Page /</span><b>Share card</b></span>
        {scan && (
          <span className="shacts">
            <button className="backbtn tip" data-tip="Download PNG" aria-label="Download PNG" onClick={download}><Icon icon={Download01Icon} size={18} /></button>
            <button className="backbtn tip" data-tip={copied ? 'Copied' : 'Copy image'} aria-label={copied ? 'Copied' : 'Copy image'} onClick={copyImage}><Icon icon={copied ? Tick02Icon : Copy01Icon} size={18} /></button>
          </span>
        )}
      </div>
      {!scan ? (
        <section className="empty">
          <span className="eic"><Icon icon={Share08Icon} size={22} /></span>
          <div className="et"><h2>Nothing to share yet</h2><p>Open this from the Page tab of a site you have inspected.</p></div>
        </section>
      ) : (
        <>
          <div className="secgroup">
            <SecLabel title="Fonts used on web" open={cardOpen} onToggle={() => setCardOpen(!cardOpen)} count={`${SIZES[size][0]} × ${SIZES[size][1]}`} />
            {cardOpen && (
              <section className="section shareprev">
                <canvas ref={canvas} className={`cardcanvas ${size}`} aria-label={`Fonts used on ${scan.host}`} />
              </section>
            )}
          </div>
          <div className="secgroup">
            <SecLabel title="Fonts on the card" info="Pick up to 4 fonts to show on the card." open={fontsOpen} onToggle={() => setFontsOpen(!fontsOpen)} count="4 per card" />
            {fontsOpen && (
              <section className="section">
                <div className="chips shchips">
                  {fonts.map((f) => {
                    const on = picked.includes(f.key);
                    return (
                      <button key={f.key} className={`chip pchip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(f.key)}>
                        {on ? <Icon icon={Tick02Icon} size={16} stroke={1.8} /> : <Icon icon={PlusSignIcon} size={16} stroke={1.8} />}
                        {f.displayName || f.family}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
          <div className="secgroup">
            <SecLabel title="Size" open={sizeOpen} onToggle={() => setSizeOpen(!sizeOpen)} />
            {sizeOpen && (
              <section className="section">
                <div className="seg shareseg" role="group" aria-label="Size">
                  <button aria-pressed={size === 'landscape'} onClick={() => setSize('landscape')}>Landscape</button>
                  <button aria-pressed={size === 'portrait'} onClick={() => setSize('portrait')}>Portrait</button>
                </div>
                <div className="row">
                  <span className="grow">Watermark “Font Finder Plus”</span>
                  <button className="switch" role="switch" aria-checked={watermark} aria-label="Watermark" onClick={() => setWatermark(!watermark)} />
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </>
  );
}

/** True when the panel shows its dark theme (set in Settings, or the computer's when Settings says System). */
export function usePanelDark(): boolean {
  const read = () => {
    const t = document.documentElement.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  };
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const on = () => setDark(read());
    const mo = new MutationObserver(on);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', on);
    return () => { mo.disconnect(); media.removeEventListener('change', on); };
  }, []);
  return dark;
}
