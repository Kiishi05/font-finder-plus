import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { db } from '../../shared/db';
import { googleFamily } from '../../shared/catalog';
import { ArrowLeft01Icon, Copy01Icon, Download01Icon, Tick02Icon } from '../../shared/icons';
import { SecLabel } from '../components/Block';
import { Icon } from '../components/Icon';
import { canvasBlob, cardFontFor, downloadBlob, drawFontCard, fontCssFor, slug, type CardSize } from '../lib/cards';
import { usePanelDark } from './SiteShareView';

const MAX_TEXT = 60;

/** A share card image for one font. */
export function ShareView({ fontId, onBack, toast, from = 'Details' }: { fontId: string; onBack: () => void; toast: (m: string) => void; from?: string }) {
  const rec = useLiveQuery(() => db.fonts.get(fontId), [fontId]);
  const [size, setSize] = useState<CardSize>('landscape');
  // The card is the panel's opposite: a dark card on the light panel, a light card on the dark one.
  const theme = usePanelDark() ? 'light' : 'dark';
  const [text, setText] = useState('The quick brown fox jumps over the lazy dog');
  const [watermark, setWatermark] = useState(true);
  const [prevOpen, setPrevOpen] = useState(true);
  const [cardOpen, setCardOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  const gf = rec ? googleFamily(rec.catalogFamily ?? rec.displayName ?? rec.family) : null;
  const by = rec ? (gf?.d.length ? `By ${gf.d[0]}` : rec.designers?.length ? `By ${rec.designers[0]}` : rec.foundry ? `By ${rec.foundry}` : '') : '';

  useEffect(() => {
    if (!rec || !canvas.current) return;
    let off = false;
    (async () => {
      const css = await fontCssFor(rec);
      if (off || !canvas.current) return;
      await drawFontCard(canvas.current, { size, theme, text: text || ' ', font: cardFontFor(rec, css), by, watermark });
    })();
    return () => { off = true; };
  }, [rec, size, theme, text, by, watermark]);

  if (rec === undefined) return null;
  const name = rec ? rec.displayName ?? rec.family : '';
  const file = `${slug(name)}-${size}.png`;
  const download = async () => { if (canvas.current) downloadBlob(await canvasBlob(canvas.current), file); };
  const copy = async () => {
    if (!canvas.current) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvasBlob(canvas.current) })]);
      toast('Copied the image');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast("Couldn't copy. Use Download");
    }
  };

  return (
    <div className="dshareview">
      <div className="subtop shtop">
        <button className="backbtn tip" data-tip="Back to the font" aria-label="Back" onClick={onBack}><Icon icon={ArrowLeft01Icon} size={18} /></button>
        <span className="crumb"><span>{from} /</span><b>{name || 'Share card'}</b></span>
        {rec && (
          <span className="shacts">
            <button className="backbtn tip" data-tip="Download PNG" aria-label="Download PNG" onClick={download}><Icon icon={Download01Icon} size={18} /></button>
            <button className="backbtn tip" data-tip={copied ? 'Copied' : 'Copy image'} aria-label={copied ? 'Copied' : 'Copy image'} onClick={copy}><Icon icon={copied ? Tick02Icon : Copy01Icon} size={18} /></button>
          </span>
        )}
      </div>
      {!rec ? (
        <div className="empty"><div className="et"><h2>Nothing to share yet</h2><p>This font is not in your library yet. Save it first.</p></div></div>
      ) : (
        <>
          <div className="secgroup">
            <SecLabel title="Preview" open={prevOpen} onToggle={() => setPrevOpen(!prevOpen)} />
            {prevOpen && (
              <section className="section shareprev">
                <canvas ref={canvas} className="cardcanvas" aria-label={`Share card for ${name}`} />
              </section>
            )}
          </div>
          <div className="secgroup">
            <SecLabel title="Card" open={cardOpen} onToggle={() => setCardOpen(!cardOpen)} />
            {cardOpen && (
              <section className="section fcardctl">
                <div className="seg shareseg" role="group" aria-label="Size">
                  <button aria-pressed={size === 'landscape'} onClick={() => setSize('landscape')}>Landscape</button>
                  <button aria-pressed={size === 'portrait'} onClick={() => setSize('portrait')}>Portrait</button>
                </div>
                <label className="fld">
                  <span className="fl"><span>Text</span><span className="cc">{text.length}/{MAX_TEXT}</span></span>
                  <textarea className="field" rows={3} maxLength={MAX_TEXT} value={text} onChange={(e) => setText(e.target.value)} aria-label="Card text" />
                </label>
                <div className="row">
                  <span className="grow">Watermark “Font Finder Plus”</span>
                  <button className="switch sm" role="switch" aria-checked={watermark} aria-label="Watermark" onClick={() => setWatermark(!watermark)} />
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
