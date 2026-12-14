// Select an area and take its screenshot straight away (from the dock or the side panel).
import { hideUi } from './inspector';
import { fontsInRect } from './scan';
import { selectArea } from './select';

export interface PickedArea {
  rect: { x: number; y: number; w: number; h: number; dpr: number };
  inside: ReturnType<typeof fontsInRect> | null;
  /** The area as a PNG data URL, taken the moment the drag ends. */
  shot?: string;
}

/** Tell the side panel a selection is on, so it keeps its own work out of the way. */
function selecting(state: 'on' | 'taken' | 'off') {
  try {
    chrome.runtime.sendMessage({ type: 'ffp:area-selecting', state }, () => void chrome.runtime.lastError);
  } catch {
    /* the extension was reloaded */
  }
}

export async function pickArea(): Promise<PickedArea | null> {
  hideUi(true);
  selecting('on');
  const rect = await selectArea();
  if (!rect) {
    hideUi(false);
    selecting('off');
    return null;
  }
  selecting('taken');
  // The overlay and the dock are gone from the screen: take the picture first, then read the page.
  const res = await new Promise<{ ok?: boolean; shot?: string } | undefined>((done) =>
    chrome.runtime.sendMessage({ type: 'ffp:capture-area', rect, vw: innerWidth }, (r) => {
      void chrome.runtime.lastError;
      done(r);
    }),
  );
  let inside: PickedArea['inside'] = null;
  try {
    inside = fontsInRect(rect);
  } catch {
    /* the page's own text could not be read: the picture still is */
  }
  hideUi(false);
  return { rect, inside, shot: res?.ok ? res.shot : undefined };
}

/** The dock's Select an area: pick it here and hand it to the Image tab. */
export async function pickAreaForPanel() {
  const a = await pickArea();
  if (!a) return;
  chrome.runtime.sendMessage({ type: 'ffp:area-picked', pending: { ...a, pageUrl: location.href } }, () => void chrome.runtime.lastError);
}
