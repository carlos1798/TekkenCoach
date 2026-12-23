import {
  useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode,
} from 'react';
import {
  Check, Coffee, Database, Download, ExternalLink, FolderOpen, Gamepad2, Globe, Info, Languages, PictureInPicture2, RotateCcw,
  ShieldCheck, Sparkles, Upload, Volume2, X,
} from 'lucide-react';
import { version } from '../../package.json';
import type { OpenDojoStatus } from '../../server/opendojo';
import { OPENDOJO_REPOSITORY } from '../../shared/opendojo';
import type {
  CodexStatus, KeyboardBindingMap, LiveCoachConfig, PlayerSide, TokenUsageSummary,
} from '../../shared/types';
import { useI18n } from '../i18n';
import { DESKTOP_RELEASES_URL, isWebEdition, REPOSITORY_URL, SUPPORT_URL } from '../lib/assets';
import { downloadBackup, parseBackup, restoreBackup, type Backup } from '../lib/backup';
import { clearComboAnalytics, loadComboAnalytics } from '../lib/comboAnalytics';
import { isDesktop } from '../lib/desktop';
import { DEFAULT_KEYBINDS, prettyCode, useKeyCapture } from '../lib/keybinds';
import { DEFAULT_MENU_KEYS, MENU_FIELDS, saveMenuKeys, useMenuKeys } from '../lib/practiceMenu';
import { openDojoFailText } from '../lib/openDojoI18n';
import { readReducedMotion, saveReducedMotion } from '../lib/preferences';
import { canSpeak, findVoice, speak } from '../lib/speech';
import { KeybindEditor } from './KeybindEditor';
import { ModelSelect } from './LiveCommentaryBar';
import { buttonStyles, MoveNotation, type ButtonStyle } from './MoveNotation';
import { OpenDojoContext, openDojoRequest, useOpenDojoStatus, useOpenDojoText } from './OpenDojoModal';
import { OverlayContext, OverlaySettings } from './OverlayControls';
import { SettingRow, SettingSwitch } from './ui';
import { WindowStrip } from './WindowControls';
import './options-modal.css';

const CATEGORIES = [
  ['general', Languages], ['controls', Gamepad2], ['overlay', PictureInPicture2],
  ['luna', Sparkles], ['data', Database], ['about', Info],
] as const;
type CategoryId = (typeof CATEGORIES)[number][0];

const HOTKEYS = [
  ['F6', 'opt.hkRecord'], ['F7', 'opt.hkOverlay'], ['F8', 'opt.hkReset'], ['F9', 'opt.hkLuna'], ['F10', 'opt.hkNext'],
] as const;

interface OptionsModalProps {
  side: PlayerSide;
  buttonStyle: ButtonStyle;
  keybinds: KeyboardBindingMap;
  liveConfig: LiveCoachConfig;
  codexStatus: CodexStatus | null;
  tokenStats: TokenUsageSummary;
  onChangeSide: (side: PlayerSide) => void;
  onButtonStyle: (style: ButtonStyle) => void;
  onUpdateKeybinds: (patch: Partial<KeyboardBindingMap>) => void;
  onUpdateLiveConfig: (patch: Partial<LiveCoachConfig>) => void;
  onResetTokenStats: () => void;
  onDojoReset: () => void;
  onClose: () => void;
}

export function OptionsModal(props: OptionsModalProps) {
  const { onClose } = props;
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState<CategoryId>('general');

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    tabs.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = previous; };
  }, []);

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? CATEGORIES.length - 1
      : step && (CATEGORIES.findIndex(([id]) => id === category) + step + CATEGORIES.length) % CATEGORIES.length;
    if (target === undefined) return;
    event.preventDefault();
    setCategory(CATEGORIES[target][0]);
    event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[target].focus();
  }

  return (
    <dialog ref={dialog} className="options-modal" aria-labelledby="options-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="options-frame">
        <header className="options-head">
          <h1 id="options-title">{t('top.settings')}</h1>
          <span className="options-keys" dir="ltr"><kbd>Ctrl</kbd> <kbd>,</kbd></span>
          <button type="button" className="options-close" onClick={onClose}
            aria-label={t('common.close')} title={`${t('common.close')} (Esc)`}><X size={20} /></button>
        </header>
        <div className="options-tabs" role="tablist" aria-label={t('opt.categories')} ref={tabs} onKeyDown={moveTab}>
          {CATEGORIES.map(([id, Icon]) => (
            <button key={id} type="button" role="tab" id={`options-tab-${id}`} aria-controls="options-panel"
              aria-selected={id === category} tabIndex={id === category ? 0 : -1} onClick={() => setCategory(id)}>
              <Icon size={18} /><span>{t(`opt.${id}`)}</span>
            </button>
          ))}
        </div>
        <div className="options-body" key={category} role="tabpanel" id="options-panel" aria-labelledby={`options-tab-${category}`}>
          <h2>{t(`opt.${category}`)}</h2>
          {category === 'general' && <GeneralPanel {...props} />}
          {category === 'controls' && <ControlsPanel {...props} />}
          {category === 'overlay' && <OverlayPanel />}
          {category === 'luna' && <LunaPanel {...props} />}
          {category === 'data' && <DataPanel {...props} />}
          {category === 'about' && <AboutPanel />}
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}

function Group({ title, hint, action, children }: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="options-group">
      <div className="options-group-head">
        <div><h3>{title}</h3>{hint && <p>{hint}</p>}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

function ChoiceButtons<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: Array<[id: T, name: string]>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}><bdi>{name}</bdi></button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ General

function GeneralPanel({ side, onChangeSide }: OptionsModalProps) {
  const { t, locale, LOCALES, setLocale } = useI18n();
  const [reduced, setReduced] = useState(readReducedMotion);
  return (
    <>
      <Group title={t('opt.language')} hint={t('opt.languageHint')}>
        <div className="language-grid" role="group" aria-label={t('opt.language')}>
          {LOCALES.map(item => (
            <button key={item.id} type="button" className="language-card" lang={item.speech}
              aria-pressed={item.id === locale} onClick={() => setLocale(item.id)}>
              <strong><bdi dir={item.dir}>{item.nativeName}</bdi></strong>
              <span lang="en">{item.region}{item.dir === 'rtl' && <b>RTL</b>}</span>
              {item.id === locale && <Check size={17} aria-hidden />}
            </button>
          ))}
        </div>
        <p className="options-note">{t('opt.languageNote')}</p>
      </Group>
      <Group title={t('opt.side')} hint={t('opt.sideHint')}>
        {/* The sides of the screen never mirror. */}
        <div dir="ltr">
          <ChoiceButtons label={t('opt.side')} value={side} onChange={onChangeSide}
            options={[['p1', t('opt.p1')], ['p2', t('opt.p2')]]} />
        </div>
      </Group>
      <div className="config-list">
        <SettingSwitch title={t('opt.motion')} hint={t('opt.motionHint')} checked={reduced}
          onChange={checked => { setReduced(checked); saveReducedMotion(checked); }} />
      </div>
    </>
  );
}

// ----------------------------------------------------------------- Controls

function ControlsPanel({ buttonStyle, keybinds, onButtonStyle, onUpdateKeybinds }: OptionsModalProps) {
  const { t } = useI18n();
  const styles = Object.entries(buttonStyles).map(([id, name]): [ButtonStyle, string] =>
    [id as ButtonStyle, id === 'keyboard' ? t('opt.keyboard') : id === 'tekken' ? 'Tekken 1-4' : name]);
  return (
    <>
      <Group title={t('opt.notation')} hint={t('opt.notationHint')}>
        <ChoiceButtons label={t('opt.notation')} value={buttonStyle} onChange={onButtonStyle} options={styles} />
        <div className="notation-preview" aria-label={t('opt.preview')} role="group">
          <MoveNotation notation="df+2 > d+4,2,1+2 > qcf+2" style={buttonStyle} />
          <code>df+2 &gt; d+4,2,1+2 &gt; qcf+2</code>
        </div>
      </Group>
      <Group title={t('in.keysTitle')} action={
        <button type="button" className="btn small" onClick={() => onUpdateKeybinds(DEFAULT_KEYBINDS)}>
          <RotateCcw size={14} /> {t('opt.resetKeys')}
        </button>
      }>
        <KeybindEditor keybinds={keybinds} onChange={onUpdateKeybinds} />
      </Group>
      {!isWebEdition && <MenuKeys />}
      {!isWebEdition && (
        <Group title={t('opt.hotkeys')}>
          <dl className="hotkey-list">
            {HOTKEYS.map(([key, label]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{t(label)}</dd></div>)}
          </dl>
        </Group>
      )}
    </>
  );
}

function MenuKeys() {
  const { t } = useI18n();
  const menuKeys = useMenuKeys();
  const [listening, setListening] = useState<string | null>(null);
  useKeyCapture(listening !== null, code => {
    if (listening) saveMenuKeys({ ...menuKeys, [listening]: code });
    setListening(null);
  }, () => setListening(null));
  return (
    <Group title={t('opt.menuKeys')} hint={t('opt.menuKeysHint')} action={
      <button type="button" className="btn small" onClick={() => {
        setListening(null);
        // Only the four keys shown here. The menu directions keep their saved values.
        saveMenuKeys({ ...menuKeys, ...Object.fromEntries(MENU_FIELDS.map(([field]) => [field, DEFAULT_MENU_KEYS[field]])) });
      }}><RotateCcw size={14} /> {t('opt.resetKeys')}</button>
    }>
      <div className="keybinds-grid">
        {MENU_FIELDS.map(([field, label]) => (
          <button key={field} type="button" className="keybind-slot" data-listening={listening === field || undefined}
            aria-pressed={listening === field} onClick={() => setListening(listening === field ? null : field)}>
            <small>{t(label)}</small>
            <kbd>{listening === field ? t('in.press') : prettyCode(menuKeys[field] ?? '')}</kbd>
          </button>
        ))}
      </div>
    </Group>
  );
}

// ------------------------------------------------------------------ Overlay

function DesktopCard({ title, hint }: { title: string; hint: string }) {
  const { t } = useI18n();
  return (
    <div className="desktop-card">
      <h3><Info size={18} /> {title}</h3>
      <p>{hint}</p>
      <a className="btn primary" href={DESKTOP_RELEASES_URL} target="_blank" rel="noopener noreferrer">
        <Download size={16} /> {t('opt.download')}
      </a>
    </div>
  );
}

function OverlayPanel() {
  const { t } = useI18n();
  const { overlay, update } = useContext(OverlayContext);
  if (isWebEdition) return <DesktopCard title={t('opt.webOverlay')} hint={t('opt.webOverlayHint')} />;
  return (
    <>
      {overlay && (
        <div className="config-list">
          <SettingSwitch title={t('opt.showOverlay')} hint={t('opt.showOverlayHint')} checked={overlay.enabled && overlay.visible}
            onChange={on => void update(on ? { enabled: true, visible: true } : { enabled: false })} />
        </div>
      )}
      <OverlaySettings />
    </>
  );
}

// --------------------------------------------------------------------- Luna

/** Voices load in the background in most browsers. */
function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  useEffect(() => {
    if (!canSpeak()) return;
    const synth = window.speechSynthesis;
    const load = () => { if (synth.getVoices().length) setVoices(synth.getVoices()); };
    load();
    synth.addEventListener('voiceschanged', load);
    return () => synth.removeEventListener('voiceschanged', load);
  }, []);
  return voices;
}

function LunaPanel({ liveConfig, codexStatus, tokenStats, onUpdateLiveConfig, onResetTokenStats }: OptionsModalProps) {
  const { t, rich, localeMeta } = useI18n();
  const voices = useVoices();
  const numbers = new Intl.NumberFormat(localeMeta.speech);
  const connection = codexStatus?.loggedIn ? 'opt.connected' : codexStatus?.installed ? 'opt.signedOut' : 'opt.notInstalled';
  return (
    <>
      {isWebEdition && <p className="options-note">{t('opt.webLuna')}</p>}
      <div className="config-list">
        <SettingSwitch title={t('lb.auto')} hint={t('lb.autoHint')} disabled={isWebEdition} checked={liveConfig.autoCodexComments}
          onChange={autoCodexComments => onUpdateLiveConfig({ autoCodexComments })} />
        <SettingSwitch title={t('opt.screenshots')} hint={t('opt.screenshotsHint')} disabled={isWebEdition}
          checked={liveConfig.autoCaptureWithCodex}
          onChange={autoCaptureWithCodex => onUpdateLiveConfig({ autoCaptureWithCodex })} />
        <SettingSwitch title={t('lb.next')} hint={t('lb.nextHint')} checked={liveConfig.autoAdvance}
          onChange={autoAdvance => onUpdateLiveConfig({ autoAdvance })} />
        {!isWebEdition && <ModelSelect config={liveConfig} onChange={onUpdateLiveConfig} />}
        <SettingSwitch title={t('lb.voice')} hint={t('lb.voiceHint')} disabled={!canSpeak()} checked={liveConfig.voiceEnabled}
          onChange={voiceEnabled => onUpdateLiveConfig({ voiceEnabled })} />
      </div>
      <div className="voice-test">
        <button type="button" className="btn" disabled={!canSpeak()} onClick={() => speak(t('opt.voiceSample'), localeMeta.speech)}>
          <Volume2 size={16} /> {t('opt.testVoice')}
        </button>
        <span><bdi>{localeMeta.nativeName}</bdi> · <bdi>{localeMeta.speech}</bdi></span>
        {!canSpeak() ? <p>{t('opt.noSpeech')}</p>
          : voices && !findVoice(localeMeta.speech, voices) && <p>{t('opt.noVoice', { language: localeMeta.nativeName })}</p>}
      </div>
      {!isWebEdition && (
        <>
          <Group title={t('opt.connection')}>
            <div className="connection" data-online={codexStatus?.loggedIn || undefined}>
              <i className="coach-light" data-online={!!codexStatus?.loggedIn} />
              <strong>{t(connection)}</strong>
              {codexStatus?.version && <code>{codexStatus.version}</code>}
              {!codexStatus?.loggedIn && <p>{rich('opt.loginHelp', { cmd: <code>codex login</code> })}</p>}
            </div>
          </Group>
          <Group title={t('opt.tokens')} action={
            <button type="button" className="btn small" disabled={!tokenStats.totalCalls} onClick={onResetTokenStats}>
              <RotateCcw size={14} /> {t('opt.resetTokens')}
            </button>
          }>
            <dl className="token-stats">
              {([
                ['hud.total', tokenStats.totalTokens], ['opt.tokInput', tokenStats.totalInputTokens],
                ['opt.tokCached', tokenStats.totalCachedTokens], ['opt.tokOutput', tokenStats.totalOutputTokens],
                ['opt.tokCalls', tokenStats.totalCalls],
              ] as const).map(([label, value]) => (
                <div key={label}><dt>{t(label)}</dt><dd dir="ltr">{numbers.format(value)}</dd></div>
              ))}
            </dl>
          </Group>
        </>
      )}
    </>
  );
}

// --------------------------------------------------------------------- Data

type Notice = { ok: boolean; key: 'opt.exported' | 'opt.importInvalid' | 'opt.backupFailed' | 'opt.resetDojoDone' };

function Confirm({ children, action, onConfirm, onCancel }: {
  children: ReactNode;
  action: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="options-confirm" role="alertdialog" aria-label={action}>
      <p>{children}</p>
      <div className="controls">
        <button type="button" className="btn primary" onClick={onConfirm}>{action}</button>
        <button type="button" className="btn" autoFocus onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}

function DataPanel({ onDojoReset }: OptionsModalProps) {
  const { t, rich } = useI18n();
  const file = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<{ name: string; backup: Backup } | null>(null);
  const [confirmDojo, setConfirmDojo] = useState(false);
  const [recorded, setRecorded] = useState(() => Object.values(loadComboAnalytics()).filter(runs => runs.length).length);

  async function exportFile() {
    try {
      await downloadBackup();
      setNotice({ ok: true, key: 'opt.exported' });
    } catch {
      setNotice({ ok: false, key: 'opt.backupFailed' });
    }
  }

  async function readFile(selected: File | undefined) {
    if (!selected) return;
    setNotice(null);
    const backup = parseBackup(await selected.text());
    if (backup) setPending({ name: selected.name, backup });
    else setNotice({ ok: false, key: 'opt.importInvalid' });
  }

  async function importFile(backup: Backup) {
    setPending(null);
    try {
      await restoreBackup(backup);
      window.location.reload();
    } catch {
      setNotice({ ok: false, key: 'opt.backupFailed' });
    }
  }

  return (
    <>
      <Group title={t('opt.backup')} hint={t('opt.backupHint')}>
        <div className="controls">
          <button type="button" className="btn" onClick={exportFile}><Download size={16} /> {t('opt.export')}</button>
          <button type="button" className="btn" onClick={() => file.current?.click()}><Upload size={16} /> {t('opt.import')}</button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={event => {
            void readFile(event.target.files?.[0]);
            event.target.value = '';
          }} />
        </div>
        {pending && (
          <Confirm action={t('opt.importYes')} onConfirm={() => void importFile(pending.backup)} onCancel={() => setPending(null)}>
            {rich('opt.importConfirm', { file: <code>{pending.name}</code> })}
          </Confirm>
        )}
      </Group>
      <Group title={t('opt.dojoStats')} hint={t('opt.dojoStatsHint', { count: recorded })} action={
        <button type="button" className="btn" disabled={!recorded || confirmDojo} onClick={() => { setNotice(null); setConfirmDojo(true); }}>
          <RotateCcw size={15} /> {t('opt.resetDojo')}
        </button>
      }>
        {confirmDojo && (
          <Confirm action={t('opt.resetDojoYes')} onCancel={() => setConfirmDojo(false)} onConfirm={() => {
            clearComboAnalytics();
            onDojoReset();
            setRecorded(0);
            setConfirmDojo(false);
            setNotice({ ok: true, key: 'opt.resetDojoDone' });
          }}>{t('opt.resetDojoConfirm')}</Confirm>
        )}
      </Group>
      <div role="status">
        {notice && <div className={`diagnostic-box ${notice.ok ? 'success' : 'missed'}`}>{t(notice.key)}</div>}
      </div>
      <OpenDojoSettings />
      <Group title={t('opt.sources')} hint={t('opt.sourcesHint')}>
        <div className="controls">
          <LinkButton href="https://tekkendocs.com">TekkenDocs</LinkButton>
          <LinkButton href="https://wavu.wiki">Wavu Wiki</LinkButton>
        </div>
      </Group>
    </>
  );
}

function OpenDojoSettings() {
  const { locale } = useI18n();
  const ot = useOpenDojoText();
  const openDojo = useContext(OpenDojoContext);
  const [status, setStatus] = useOpenDojoStatus();
  /** Null shows the folder in use. */
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function saveFolder(customDir: string | null) {
    try {
      setStatus(await openDojoRequest<OpenDojoStatus>('config', { customDir }));
      setDraft(null);
      setNotice({ ok: true, text: ot(customDir === null ? 'folderAuto' : 'folderSaved') });
    } catch (error) {
      setNotice({ ok: false, text: openDojoFailText(locale, (error as Error).message) });
    }
  }

  return (
    <Group title="OpenDojo" hint={ot('settingsHint')}>
      <div className="controls">
        {status && <span className="tag" data-kind={status.installed ? 'beginner' : 'wall'}>
          {status.installed && <Check size={14} />} {ot(status.installed ? 'detected' : 'notDetected')}
        </span>}
        {!!status?.drillCount && <span className="tag">{ot('drillCount', { count: status.drillCount })}</span>}
        <button type="button" className="btn" aria-haspopup="dialog" onClick={() => openDojo({ tab: 'library' })}>
          <FolderOpen size={16} /> {ot('browse')}
        </button>
        {!status?.installed && <LinkButton href={OPENDOJO_REPOSITORY}>{ot('getIt')}</LinkButton>}
      </div>
      {status && (
        <form className="od-folder" onSubmit={event => { event.preventDefault(); void saveFolder(draft ?? ''); }}>
          <label htmlFor="od-folder">{ot('folder')}</label>
          <input id="od-folder" className="mono" spellCheck={false} autoComplete="off" value={draft ?? status.drillsDir ?? ''}
            placeholder="D:\SteamLibrary\steamapps\common\TEKKEN 8\Polaris\Binaries\Win64\opendojo"
            onChange={event => { setDraft(event.target.value); setNotice(null); }} />
          <button type="submit" className="btn" disabled={!draft?.trim()}>{ot('folderSave')}</button>
          {status.customDir && <button type="button" className="btn" onClick={() => void saveFolder(null)}>
            <RotateCcw size={15} /> {ot('folderReset')}
          </button>}
        </form>
      )}
      <div role="status">
        {notice && <div className={`diagnostic-box ${notice.ok ? 'success' : 'missed'}`}>{notice.text}</div>}
      </div>
    </Group>
  );
}

// -------------------------------------------------------------------- About

function LinkButton({ href, icon, children }: { href: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <a className="btn" href={href} target="_blank" rel="noopener noreferrer">
      {icon ?? <ExternalLink size={15} />} {children}
    </a>
  );
}

function AboutPanel() {
  const { t } = useI18n();
  return (
    <>
      <div className="about-head">
        <div className="brand"><span>Tekken<b>Coach</b></span></div>
        <span className="tag">{t('opt.version', { version: `v${version}` })}</span>
        <span className="tag" data-kind="mini">
          {isWebEdition && <Globe size={14} />}
          {t('opt.runtime')}: {t(isDesktop ? 'opt.rtDesktop' : isWebEdition ? 'opt.rtWeb' : 'opt.rtLocal')}
        </span>
      </div>
      <Group title={<><ShieldCheck size={17} /> {t('opt.fairPlay')}</>}>
        <ul>
          <li>{t('opt.fair1')}</li>
          <li>{t('opt.fair2')}</li>
          <li>{t('opt.fair3')}</li>
        </ul>
      </Group>
      <Group title={t('opt.links')}>
        <div className="controls">
          <LinkButton href={REPOSITORY_URL}>GitHub</LinkButton>
          <LinkButton href={DESKTOP_RELEASES_URL} icon={<Download size={15} />}>{t('opt.releases')}</LinkButton>
        </div>
      </Group>
      <Group title={t('top.support')} hint={t('opt.supportHint')} action={
        <a className="support-pill" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer"><Coffee size={16} /> Buy Me a Coffee</a>
      } />
    </>
  );
}
