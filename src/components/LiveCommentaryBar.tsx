import React, { useState, type ReactNode } from 'react';
import { Camera, ChevronDown, Loader2, Settings2, Sparkles } from 'lucide-react';
import type { CodexModelId, LiveCoachConfig, LiveComment } from '../../shared/types';
import { useI18n, type LocaleId } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { Popover, SettingRow, SettingSwitch } from './ui';

interface LiveCommentaryBarProps {
  comments: LiveComment[];
  config: LiveCoachConfig;
  thinking: boolean;
  tekkenDetected: boolean;
  codexLoggedIn: boolean;
  onUpdateConfig: (patch: Partial<LiveCoachConfig>) => void;
  onTriggerLiveComment: (captureScreen: boolean) => void;
  extraTools?: ReactNode;
}

const SOURCE_LABELS: Record<LiveComment['source'], string> = {
  instant: 'Instant',
  codex: 'Luna AI',
  vision: 'Vision AI',
};

const SWITCHES = [
  ['autoCodexComments', 'lb.auto', 'lb.autoHint'],
  ['voiceEnabled', 'lb.voice', 'lb.voiceHint'],
  ['autoAdvance', 'lb.next', 'lb.nextHint'],
] as const;

export function ModelSelect({ config, onChange }: {
  config: LiveCoachConfig;
  onChange: (patch: Partial<LiveCoachConfig>) => void;
}) {
  const { t } = useI18n();
  return (
    <SettingRow title={t('lb.model')} hint={t('lb.modelHint')}>
      <select className="select" value={config.liveModel} onChange={event => {
        const model = event.target.value as CodexModelId;
        onChange({ liveModel: model, deepModel: model });
      }}>
        <option value="gpt-6-luna">Luna 6 · {t('lb.fast')}</option>
        <option value="gpt-5.6-luna">Luna 5.6 · {t('lb.fast')}</option>
        <option value="gpt-6.3-astra">Astra 6.3 · {t('lb.deep')}</option>
      </select>
    </SettingRow>
  );
}

function CommentText({ comment: { text, moveNotation } }: { comment: LiveComment }) {
  return (
    <>
      <RichCoachText text={text} />
      {moveNotation && !text.includes(moveNotation) && (
        <span className="inline-move"><MoveNotation notation={moveNotation} size="sm" /></span>
      )}
    </>
  );
}

export const LiveCommentaryBar: React.FC<LiveCommentaryBarProps> = ({
  comments,
  config,
  thinking,
  tekkenDetected,
  codexLoggedIn,
  onUpdateConfig,
  onTriggerLiveComment,
  extraTools,
}) => {
  const { t, locale, LOCALES, setLocale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const latest = comments[0] ?? null;
  const feed = comments.slice(0, 7);

  return (
    <>
      <div className="dock-row coach-row" data-tone={latest?.tone ?? 'coach'} aria-label={t('nav.coach')}>
        <span className="caster-tag" data-source={latest?.source ?? 'codex'}>
          {thinking ? <><Loader2 size={13} className="spin" /> {t('common.analyzing')}</> : latest ? SOURCE_LABELS[latest.source] : t('nav.coach')}
        </span>
        {latest ? (
          <button className="caster-line" aria-expanded={expanded} title={latest.text}
            onClick={() => setExpanded(v => !v)}>
            <span role="status"><CommentText comment={latest} /></span>
            <ChevronDown size={16} className="chevron" />
          </button>
        ) : (
          <p className="caster-line">{t('lb.start')}</p>
        )}

        <div className="controls dock-tools">
          <button className="btn small ai" disabled={thinking || !codexLoggedIn} onClick={() => onTriggerLiveComment(false)}
            title={t('lb.commentTitle')}>
            <Sparkles size={14} />{t('lb.comment')}
          </button>
          <button className="btn small ai" disabled={thinking || !codexLoggedIn} onClick={() => onTriggerLiveComment(true)}
            title={t('lb.lookTitle')}>
            <Camera size={14} />{t(tekkenDetected ? 'lb.lookTekken' : 'lb.lookScreen')}
          </button>
          <Popover label={t('lb.config')} open={showConfig} onOpenChange={setShowConfig}
            trigger={<><Settings2 size={16} />Live AI</>}>
            <h3>{t('nav.coach')}</h3>
            <div className="config-list">
              {SWITCHES.map(([key, title, hint]) => (
                <SettingSwitch key={key} title={t(title)} hint={t(hint)} checked={config[key]}
                  onChange={checked => onUpdateConfig({ [key]: checked })} />
              ))}
              <ModelSelect config={config} onChange={onUpdateConfig} />
              <SettingRow title={t('lb.language')} hint={t('lb.languageHint')}>
                <select className="select" value={locale} onChange={event => setLocale(event.target.value as LocaleId)}>
                  {LOCALES.map(({ id, nativeName }) => <option key={id} value={id}>{nativeName}</option>)}
                </select>
              </SettingRow>
            </div>
          </Popover>
          {extraTools}
        </div>
      </div>

      {expanded && latest && (
        <ul className="caster-feed">
          {feed.map((item) => (
            <li key={item.id}>
              <span className="caster-tag" data-source={item.source}>
                {SOURCE_LABELS[item.source]}{item.latencyMs ? ` · ${(item.latencyMs / 1000).toFixed(1)}s` : ''}
              </span>
              <span><CommentText comment={item} /></span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
};
