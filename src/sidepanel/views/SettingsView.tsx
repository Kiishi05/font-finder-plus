import { useEffect, useState } from 'react';
import { CATALOG_COUNT, CATALOG_DATE } from '../../shared/catalog';
import { db } from '../../shared/db';
import { Alert02Icon, ArrowLeft01Icon, ArrowUpRight01Icon, Download01Icon, InformationCircleIcon, Tick02Icon, Upload01Icon, ViewIcon, ViewOffIcon } from '../../shared/icons';
import type { Settings } from '../../shared/settings';
import { hasAllSitesAccess, requestAllSitesAccess } from '../../shared/settings';
import { Icon } from '../components/Icon';
import { exportLibrary, importLibrary } from '../lib/backup';
import { downloadBlob } from '../lib/cards';

interface Props {
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  toast: (m: string) => void;
  /** Back to the view Settings was opened from. */
  onBack?: () => void;
}

const KEY_GUIDE = 'https://developers.google.com/fonts/docs/developer_api#APIKey';

const longDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={onChange} />;
}

function Thumb({ kind }: { kind: 'system' | 'light' | 'dark' }) {
  return (
    <span className={`thumb ${kind}`} aria-hidden="true">
      <i className="tb" />
      <i className="c" />
      <i className="l1" />
      <i className="l2" />
    </span>
  );
}

export function SettingsView({ settings, update, toast, onBack }: Props) {
  const [key, setKey] = useState(settings.googleFontsApiKey);
  const [show, setShow] = useState(false);
  const [test, setTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'error'; text?: string }>({ state: 'idle' });
  const [access, setAccess] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);

  useEffect(() => setKey(settings.googleFontsApiKey), [settings.googleFontsApiKey]);
  useEffect(() => {
    hasAllSitesAccess().then(setAccess);
  }, []);

  /** Asks Google whether the key works. True only when it does. */
  const testKey = async (): Promise<boolean> => {
    setTest({ state: 'testing' });
    try {
      const res = await fetch(`https://www.googleapis.com/webfonts/v1/webfonts?key=${encodeURIComponent(key.trim())}&sort=alpha`);
      if (!res.ok) {
        setTest({ state: 'error', text: res.status === 400 || res.status === 403 ? 'Google did not accept this key. Check that the Web Fonts Developer API is turned on for it.' : `Google answered ${res.status}.` });
        return false;
      }
      const json = await res.json();
      if (!Array.isArray(json.items) || !json.items.length) {
        setTest({ state: 'error', text: 'Google answered, but sent no fonts for this key.' });
        return false;
      }
      setTest({ state: 'ok', text: `The key works. The live list has ${json.items.length.toLocaleString('en-GB')} families.` });
      return true;
    } catch {
      setTest({ state: 'error', text: 'Could not reach Google Fonts. Check your connection.' });
      return false;
    }
  };

  const toggleAccess = async () => {
    if (access) {
      await chrome.permissions.remove({ origins: ['<all_urls>'] });
      setAccess(false);
      toast('Turned off');
    } else {
      const ok = await requestAllSitesAccess();
      setAccess(ok);
      if (ok) toast('Can read fonts on every site');
    }
  };

  const doExport = async () => {
    const data = await exportLibrary();
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `font-finder-plus-library-${new Date().toISOString().slice(0, 10)}.json`);
    toast('Library exported');
  };

  const doImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await importLibrary(JSON.parse(await file.text()));
      toast('Library imported');
    } catch (err) {
      toast(err instanceof SyntaxError ? 'Not a valid JSON file' : err instanceof Error ? err.message : "Couldn't import this file");
    }
  };

  const paused = settings.seenPaused.length;
  const saved = !!settings.googleFontsApiKey;

  return (
    <div className="settings stw">
      <div className="subtop shtop">
        <button className="backbtn tip" aria-label="Back" data-tip="Back" onClick={onBack}>
          <Icon icon={ArrowLeft01Icon} size={18} />
        </button>
        <h1 className="crumb"><b>Settings</b></h1>
        <span aria-hidden="true" />
      </div>

      <Group title="Appearance">
        <Row title="Theme" info="How the side panel and the hover card look. System follows your computer." />
        <div className="themes" role="radiogroup" aria-label="Theme">
          {(['system', 'light', 'dark'] as const).map((t) => (
            <button key={t} className="tcard" role="radio" aria-checked={settings.theme === t} onClick={() => update({ theme: t })}>
              <Thumb kind={t} />
              <span className="tl">{t === 'system' ? 'System' : t === 'light' ? 'Light' : 'Dark'}</span>
            </button>
          ))}
        </div>
      </Group>

      <Group title="Measuring">
        <Row title="Size unit" info="The unit text sizes are shown in on the hover card. Other units also show the size in px." aside="On the hover card" />
        <div className="units" role="radiogroup" aria-label="Size unit">
          {(['px', 'rem', 'em', 'pt'] as const).map((u) => (
            <button key={u} role="radio" aria-checked={(settings.sizeUnit ?? 'px') === u} onClick={() => update({ sizeUnit: u })}>{u}</button>
          ))}
        </div>
      </Group>

      <Group title="Behaviour" rows>
        <Row
          title="Read fonts on every site"
          desc="Reads each page as it opens"
        >
          <Switch on={access} label="Read fonts on every site" onChange={toggleAccess} />
        </Row>
        <Row
          title="Keep fonts I've seen"
          desc={paused ? `Kept in Library, except on ${paused} paused ${paused === 1 ? 'site' : 'sites'}` : 'Fonts on pages you read, kept in Library'}
        >
          <Switch
            on={settings.seenEnabled}
            label="Keep fonts I've seen"
            onChange={() => {
              update({ seenEnabled: !settings.seenEnabled });
              toast(settings.seenEnabled ? "Fonts I've seen is off" : "Fonts I've seen is on");
            }}
          />
        </Row>
      </Group>

      <Group title="Google Fonts">
        <div className="khead">
          <span className="kt"><b>API key</b><span className={`ktag${saved ? ' on' : ''}`}>{saved ? <><Icon icon={Tick02Icon} size={12} />Added</> : 'Optional'}</span></span>
          <p className="sdesc">
            Uses Google's live list instead of the built-in {CATALOG_COUNT.toLocaleString('en-GB')} fonts from {longDate(CATALOG_DATE)}.{' '}
            {!saved && <a className="getkey" href={KEY_GUIDE} target="_blank" rel="noreferrer">How to get a key<Icon icon={ArrowUpRight01Icon} size={12} /></a>}
          </p>
        </div>
        <div className="kbody">
          <div className="keyfield">
            <input
              type={show ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your key"
              aria-label="Google Fonts API key"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setTest({ state: 'idle' });
              }}
            />
            <button className="iconbtn sm tip tipr" aria-label={show ? 'Hide key' : 'Show key'} data-tip={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}>
              <Icon icon={show ? ViewOffIcon : ViewIcon} size={16} />
            </button>
          </div>
          {test.text && (
            <div className={`result ${test.state === 'ok' ? 'ok' : 'err'}`} role="status">
              <Icon icon={test.state === 'ok' ? Tick02Icon : Alert02Icon} size={14} />
              <span>{test.text}</span>
            </div>
          )}
          <div className="pair">
            <button className="btn" disabled={!key.trim() || test.state === 'testing'} onClick={() => void testKey()}>
              {test.state === 'testing' ? 'Testing…' : 'Test key'}
            </button>
            <button
              className="btn primary"
              disabled={(!key.trim() && !saved) || test.state === 'testing'}
              onClick={async () => {
                // Only a key Google accepts is saved: a wrong one would quietly break the live list.
                if (key.trim() && !(await testKey())) {
                  toast('Key not saved');
                  return;
                }
                update({ googleFontsApiKey: key.trim() });
                toast(key.trim() ? 'Key saved' : 'Key removed');
              }}
            >
              {test.state === 'testing' ? 'Checking…' : key.trim() || !saved ? 'Save key' : 'Remove key'}
            </button>
          </div>
        </div>
      </Group>

      <Group title="Your data" rows note="Nothing about your browsing is sent anywhere. Font files only come from the sites that already use them.">
        <Row title="Export library" desc="Fonts, collections and boards as a file">
          <button className="btn sm2" onClick={doExport}><Icon icon={Download01Icon} size={16} />Export</button>
        </Row>
        <Row title="Import library" desc="Adds to what you have, nothing is replaced">
          <label className="btn sm2">
            <Icon icon={Upload01Icon} size={16} />Import
            <input type="file" accept="application/json,.json" aria-label="Import a library file" hidden onChange={doImport} />
          </label>
        </Row>
        <Row title="Delete all data" desc="This can't be undone" danger>
          <button
            className={`btn sm2 ${confirmWipe ? 'dangerfill' : 'dangertext'}`}
            onBlur={() => setConfirmWipe(false)}
            onClick={async () => {
              if (!confirmWipe) { setConfirmWipe(true); return; }
              await Promise.all(db.tables.map((t) => t.clear()));
              setConfirmWipe(false);
              toast('All your data was deleted');
            }}
          >
            {confirmWipe ? 'Click to confirm' : 'Delete'}
          </button>
        </Row>
      </Group>

    </div>
  );
}

/** A label outside its card, with no fold arrow. `rows` puts a line between rows; `note` sits under the card. */
function Group({ title, rows, note, children }: { title: string; rows?: boolean; note?: string; children: React.ReactNode }) {
  return (
    <div className="sgroup">
      <h2 className="slbl">{title}</h2>
      <section className={`scard${rows ? ' rows' : ''}`}>{children}</section>
      {note && <p className="snote">{note}</p>}
    </div>
  );
}

/** A setting's name with an info tip or a line under it, then a note or a control on the right. */
function Row({ title, info, desc, aside, danger, children }: { title: string; info?: string; desc?: string; aside?: string; danger?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`srow${desc ? ' two' : ''}${danger ? ' danger' : ''}`}>
      <span className="st">
        <span className="stt">
          <b>{title}</b>
          {info && <span className="sinfo tip" data-tip={info} tabIndex={0} role="img" aria-label={info}><Icon icon={InformationCircleIcon} size={16} /></span>}
        </span>
        {desc && <span className="sdesc">{desc}</span>}
      </span>
      {aside && <span className="saside">{aside}</span>}
      {children}
    </div>
  );
}
