import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../../shared/db';
import { ArrowLeft01Icon, Delete02Icon, Download01Icon, PlusSignIcon } from '../../shared/icons';
import type { Board, FontRecord } from '../../shared/types';
import { Block } from '../components/Block';
import { EmptyState, Steps } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { FontPill, previewSource } from '../components/CollectionPicker';
import { usePreviewFamily } from '../lib/preview';
import type { ToastAction } from '../lib/hooks';

/** A board holds up to three fonts (Figma: Board image). */
export const BOARD_MAX = 3;
import { canvasBlob, cardFontFor, downloadBlob, drawBoard, fontCssFor, slug, type Theme } from '../lib/cards';

const edited = (t: number) => {
  const days = Math.floor((Date.now() - t) / 86400000);
  return days <= 0 ? 'Edited today' : days === 1 ? 'Edited yesterday' : days < 7 ? `Edited ${days} days ago` : days < 14 ? 'Edited last week' : `Edited ${new Date(t).toLocaleDateString()}`;
};

function SubTop({ parent, title, onBack, actions }: { parent: string; title: string; onBack: () => void; actions?: ReactNode }) {
  return (
    <div className="subtop shtop lbsubtop">
      <button className="backbtn tip" data-tip="Back" aria-label="Back" onClick={onBack}><Icon icon={ArrowLeft01Icon} size={18} /></button>
      <h1 className="crumb"><span>{parent} /</span><b>{title}</b></h1>
      {actions ? <span className="shacts">{actions}</span> : <span aria-hidden="true" />}
    </div>
  );
}

export function BoardsView({ onBack, onOpen }: { onBack: () => void; onOpen: (id: number) => void }) {
  const boards = useLiveQuery(() => db.boards.orderBy('updatedAt').reverse().toArray(), []);
  const create = async () => {
    const now = Date.now();
    const id = await db.boards.add({ name: 'Untitled board', fontIds: [], text: 'The quick brown fox jumps over the lazy dog', theme: 'light', createdAt: now, updatedAt: now });
    onOpen(id);
  };
  return (
    <div className="libv lbw boardsw">
      <SubTop parent="Library" title="Boards" onBack={onBack} />
      {boards && !boards.length ? (
        <EmptyState
          drawing="plain"
          title="No boards yet"
          actions={<button className="btn" onClick={create}><Icon icon={PlusSignIcon} size={16} />New board</button>}
          listTitle="How a board works"
          list={<Steps items={['Pick fonts from your library', 'Set them in your own text', 'Download it as a PNG to share']} />}
        >
          <p>A board shows fonts in your own text,<br />to share with a client or a team.</p>
        </EmptyState>
      ) : boards ? (
        <Block fixed title="Your boards" count={`${boards.length} ${boards.length === 1 ? 'board' : 'boards'}`} className="boardsblk">
          <div className="boardgrid">
            <button className="boardnew" onClick={create}>
              <span className="ic"><Icon icon={PlusSignIcon} size={18} /></span>
              <b>New board</b>
            </button>
            {boards.map((b) => (
              <button key={b.id} className="boardcard" onClick={() => onOpen(b.id!)}>
                <BoardThumb b={b} />
                <span className="meta">
                  <b>{b.name || 'Untitled board'}</b>
                  <span>{b.fontIds.length} {b.fontIds.length === 1 ? 'font' : 'fonts'} · {edited(b.updatedAt).replace('Edited ', '')}</span>
                </span>
              </button>
            ))}
          </div>
        </Block>
      ) : null}
    </div>
  );
}

/** A small picture of the board: its background and the first fonts in the board's text. */
function BoardThumb({ b }: { b: Board }) {
  const recs = useLiveQuery(() => db.fonts.bulkGet(b.fontIds.slice(0, 3)), [b.fontIds.slice(0, 3).join('|')]) ?? [];
  const fonts = recs.filter((r): r is FontRecord => !!r);
  return (
    <span className={`bthumb ${b.theme}`} aria-hidden="true">
      {fonts.length ? fonts.map((r) => <ThumbLine key={r.id} rec={r} text={b.text} />) : <span className="bempty">No fonts yet</span>}
    </span>
  );
}

function ThumbLine({ rec, text }: { rec: FontRecord; text: string }) {
  const preview = usePreviewFamily(previewSource(rec), null);
  return <span className="bt" style={{ fontFamily: preview.css }}>{text.trim() || rec.displayName || rec.family}</span>;
}

export function BoardEditor({ id, onBack, toast }: { id: number; onBack: () => void; toast: (m: string, action?: ToastAction) => void }) {
  const board = useLiveQuery(() => db.boards.get(id), [id]);
  const saved = useLiveQuery(() => db.savedFonts.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const records = useLiveQuery(() => db.fonts.bulkGet(saved.map((s) => s.fontId)), [saved.map((s) => s.fontId).join('|')]) ?? [];
  const [watermark, setWatermark] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const timer = useRef<number>();

  const update = (patch: Partial<Board>) => db.boards.update(id, { ...patch, updatedAt: Date.now() });

  useEffect(() => {
    if (!board || !canvas.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const recs = board.fontIds.map((f) => records.find((r) => r?.id === f)).filter((r): r is NonNullable<typeof r> => !!r);
      const fonts = await Promise.all(recs.map(async (r) => cardFontFor(r, await fontCssFor(r))));
      if (canvas.current) await drawBoard(canvas.current, { name: board.name, theme: board.theme, text: board.text, fonts, watermark });
    }, 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, records.length, watermark]);

  if (board === undefined) return null;
  if (!board) {
    return (
      <div className="libv lbw boardsw">
        <SubTop parent="Library" title="Boards" onBack={onBack} />
        <EmptyState drawing="plain" title="This board was deleted" actions={<button className="btn" onClick={onBack}>Back to boards</button>} />
      </div>
    );
  }

  const toggle = (fontId: string) => update({ fontIds: board.fontIds.includes(fontId) ? board.fontIds.filter((f) => f !== fontId) : [...board.fontIds, fontId].slice(0, BOARD_MAX) });
  const n = board.fontIds.length;

  const download = async () => { if (canvas.current) downloadBlob(await canvasBlob(canvas.current), `${slug(board.name)}-board.png`); };
  const name = board.name || 'Untitled board';
  const full = n >= BOARD_MAX;
  // Delete at once, with Undo in the toast for 5 seconds.
  const remove = async () => {
    const copy = { ...board };
    await db.boards.delete(id);
    onBack();
    toast(`Deleted “${name}”`, { label: 'Undo', run: () => { void db.boards.put(copy); } });
  };

  return (
    <div className="libv lbw boardsw">
      <SubTop
        parent="Boards"
        title={name}
        onBack={onBack}
        actions={<>
          <button className="backbtn tip" data-tip={n ? 'Download PNG' : 'Add fonts first'} aria-label="Download PNG" disabled={!n} onClick={download}><Icon icon={Download01Icon} size={18} /></button>
          <button className="backbtn tip tipr bdel" data-tip="Delete board" aria-label="Delete board" onClick={remove}><Icon icon={Delete02Icon} size={18} /></button>
        </>}
      />
      <section className="section bprev">
        {n ? <canvas ref={canvas} className="cardcanvas" aria-label="Board preview" /> : (
          <div className="bthumb big">
            <span className="bempty"><b>Add fonts to see the board</b><span>Pick them under Fonts on this board</span></span>
          </div>
        )}
      </section>
      <Block fixed title="Board">
        <label className="fld">
          <span className="lblabel">Name</span>
          <span className="lbfield"><input type="text" value={board.name} placeholder="Untitled board" onChange={(e) => update({ name: e.target.value })} aria-label="Board name" /></span>
        </label>
        <label className="fld">
          <span className="lblabel">Text on the board</span>
          <span className="lbfield"><input type="text" value={board.text} placeholder="No text, names only" onChange={(e) => update({ text: e.target.value })} aria-label="Board text" /></span>
        </label>
        <div className="fld">
          <span className="lblabel">Background</span>
          <div className="lbseg" role="radiogroup" aria-label="Background">
            {(['light', 'dark'] as Theme[]).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={board.theme === t} onClick={() => update({ theme: t as Board['theme'] })}>
                {t === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
        <div className="lbswitch">
          <span className="st2"><b>Show the credit line</b><span>“Font Finder Plus” at the bottom</span></span>
          <button className="switch" role="switch" aria-checked={watermark} aria-label="Show the credit line" onClick={() => setWatermark(!watermark)} />
        </div>
      </Block>
      <Block fixed title="Fonts on this board" count={`${n} of ${BOARD_MAX}`}>
        {!saved.length && <p className="lbnote">Save fonts to your library first. They then show up here.</p>}
        <div className="chips addpills">
          {records.map((r) => r && <FontPill key={r.id} rec={r} on={board.fontIds.includes(r.id)} disabled={full && !board.fontIds.includes(r.id)} onClick={() => toggle(r.id)} />)}
        </div>
        {saved.length > 0 && <p className="lbnote">{full ? 'The board is full. Remove a font to add another.' : `A board holds up to ${BOARD_MAX} fonts.`}</p>}
        {n > 0 && <button className="btn wide" onClick={() => update({ fontIds: [] })}>Clear all</button>}
      </Block>
    </div>
  );
}
