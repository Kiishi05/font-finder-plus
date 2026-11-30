import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../../../shared/db';
import { Camera01Icon, Delete02Icon } from '../../../shared/icons';
import { sendToTab } from '../../../shared/messages';
import type { Screenshot } from '../../../shared/types';
import { Icon } from '../../components/Icon';
import { Block } from '../../components/Block';

/** Screenshots of pages where you saw this font, kept with it in the library. */
export function Screenshots({ fontId, tabId, onPage, toast }: { fontId: string; tabId: number | null; onPage: boolean; toast: (m: string) => void }) {
  const specimen = useLiveQuery(() => db.specimens.where('fontId').equals(fontId).first(), [fontId]);
  const shots = useLiveQuery(async (): Promise<(Screenshot | undefined)[]> => (specimen ? db.screenshots.bulkGet(specimen.screenshotIds) : []), [specimen?.screenshotIds.join(',')]) ?? [];
  const [busy, setBusy] = useState(false);
  const urls = useMemo(() => shots.map((s) => (s ? URL.createObjectURL(s.blob) : '')), [shots]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);

  const capture = async () => {
    if (tabId == null) return;
    setBusy(true);
    try {
      const tab = await chrome.tabs.get(tabId);
      // Hide the hover card and bar so they are not in the picture.
      await sendToTab(tabId, { type: 'ffp:hide-ui', hidden: true });
      await new Promise((r) => setTimeout(r, 120));
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 82 });
      await sendToTab(tabId, { type: 'ffp:hide-ui', hidden: false });
      const blob = await (await fetch(dataUrl)).blob();
      const id = await db.screenshots.add({ blob, pageUrl: tab.url ?? '', createdAt: Date.now() });
      if (specimen?.id) await db.specimens.update(specimen.id, { screenshotIds: [...specimen.screenshotIds, id] });
      else await db.specimens.add({ fontId, screenshotIds: [id], pairing: null, notes: '', createdAt: Date.now() });
      toast('Screenshot saved with this font');
    } catch {
      if (tabId != null) sendToTab(tabId, { type: 'ffp:hide-ui', hidden: false });
      toast("Couldn't take a screenshot");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    if (!specimen?.id) return;
    await db.specimens.update(specimen.id, { screenshotIds: specimen.screenshotIds.filter((x) => x !== id) });
    await db.screenshots.delete(id);
  };

  return (
    <Block title="Where you saw it" info="Screenshots of pages where you saw this font, kept with it in your library.">
      <p className="dnote dbig">{shots.length ? 'Pages where you saw this font. Click one to see it full size.' : 'Save a screenshot of the page to remember where you saw this font.'} Screenshots stay on this computer.</p>
      {shots.length > 0 && (
        <div className="shots">
          {shots.map((s, i) =>
            s ? (
              <div key={s.id} className="shot">
                <div className="shotwrap">
                  <button className="shotimg" title={s.pageUrl} onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL(`sidepanel.html?shot=${s.id}`) })}>
                    <img src={urls[i]} alt={`Screenshot of ${s.pageUrl}`} />
                  </button>
                  <button className="shotdel tip" data-tip="Delete" aria-label="Delete screenshot" onClick={() => remove(s.id!)}><Icon icon={Delete02Icon} size={12} /></button>
                </div>
                <span className="shothost">{safeHost(s.pageUrl)}</span>
              </div>
            ) : null,
          )}
        </div>
      )}
      {onPage ? (
        <button className="btn wide" onClick={capture} disabled={busy}><Icon icon={Camera01Icon} size={16} />{busy ? 'Taking…' : 'Save a screenshot of this page'}</button>
      ) : (
        !shots.length && <span className="dnote">Open this font from the Page tab on a site to save a screenshot of where you saw it.</span>
      )}
    </Block>
  );
}

function safeHost(u: string) {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
}
