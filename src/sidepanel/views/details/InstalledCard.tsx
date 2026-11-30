import { useEffect, useState } from 'react';
import { Block } from '../../components/Block';
import { installedFaces, localFontAccessAvailable, quickInstalled, type InstalledFace } from '../../lib/installed';

export function InstalledCard({ family, onFaces }: { family: string; onFaces: (faces: InstalledFace[]) => void }) {
  const [quick, setQuick] = useState<boolean | null>(null);
  const [faces, setFaces] = useState<InstalledFace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setQuick(quickInstalled(family));
    setFaces(null);
    setError(null);
  }, [family]);

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const list = await installedFaces(family);
      setFaces(list);
      onFaces(list);
    } catch (err) {
      setError(err instanceof DOMException && err.name === 'NotAllowedError'
        ? 'Chrome did not allow access to installed fonts. You can allow it in the site settings for this extension.'
        : 'Chrome could not list installed fonts here.');
    } finally {
      setBusy(false);
    }
  };

  const installed = faces ? faces.length > 0 : quick;
  return (
    <Block title="On this computer" info="Whether this font is installed on your computer, so you can use it in design apps." count={<span className={`dinst${installed ? ' on' : ''}`}><i />{installed ? 'Installed' : 'Not installed'}</span>}>
      <p className="dnote dbig">
        {installed ? `${family} is installed, so you can use it in design apps on this computer.` : `${family} is not installed on this computer.`}
        {localFontAccessAvailable() ? ' Chrome asks once for access to your installed fonts. Nothing leaves this computer.' : ' This version of Chrome cannot list installed styles, so only a quick yes or no is shown.'}
      </p>
      {faces && faces.length > 0 && (
        <div className="chips">
          {faces.map((f) => <span key={f.postscriptName} className="chip pchip">{f.style}</span>)}
        </div>
      )}
      {localFontAccessAvailable() && <button className="btn wide" onClick={check} disabled={busy}>{busy ? 'Checking…' : faces ? 'Check again' : 'Show installed styles'}</button>}
      {error && <p className="err" style={{ margin: 0, fontSize: 13 }}>{error}</p>}
    </Block>
  );
}
