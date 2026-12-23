import type {
  ActiveSessionState,
  CharacterGuide,
  CoachingSessionPlan,
  ComboRoute,
  MatchupReport,
  SessionScenario,
} from '../../shared/types';
import { assetUrl } from '../lib/assets';
import type { LocaleId } from './types';

export type GuideDict = Record<string, string>;

const dictCache = new Map<LocaleId, GuideDict>();
const inflight = new Map<LocaleId, Promise<GuideDict>>();

export function getCachedGuideDict(locale: LocaleId): GuideDict {
  return dictCache.get(locale) ?? {};
}

export async function loadGuideDict(locale: LocaleId): Promise<GuideDict> {
  const cached = dictCache.get(locale);
  if (cached) return cached;

  const pending = inflight.get(locale);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const res = await fetch(assetUrl(`/i18n/guides/${locale}.json`));
      if (!res.ok) return {};
      const data = (await res.json()) as GuideDict;
      if (data && typeof data === 'object') {
        dictCache.set(locale, data);
        return data;
      }
      return {};
    } catch {
      return {};
    } finally {
      inflight.delete(locale);
    }
  })();

  inflight.set(locale, promise);
  return promise;
}

const ANTI_MATCHUP_TEXT: Record<
  LocaleId,
  {
    focusTag: string;
    briefing: (opp: string, player: string) => string;
    winCondition: string;
    low: string;
    standing: string;
    recordAction: (opp: string, cmd: string) => string;
    guardAfter: string;
    midscreenClose: string;
    objLow: (not: string, frames: string) => string;
    objStand: (not: string, frames: string) => string;
    tipLow: string;
    tipStand: string;
  }
> = {
  en: {
    focusTag: 'Block Punishment',
    briefing: (opp, player) =>
      `Pick ${opp} as the dummy. Record each move followed by guard and confirm the Punish indicator with ${player}.`,
    winCondition: 'Land three clean punishes per move without letting the dummy block.',
    low: 'Low',
    standing: 'Standing',
    recordAction: (opp, cmd) => `Record ${opp} doing ${cmd} and holding back. Repeat the recording.`,
    guardAfter: 'Guard All after attack',
    midscreenClose: 'Midscreen, close range',
    objLow: (not, frames) => `Crouch block and punish with ${not} (i${frames}).`,
    objStand: (not, frames) => `Stand block and punish with ${not} (i${frames}).`,
    tipLow: 'Release down to neutral and press while rising. Make sure the WS version comes out.',
    tipStand: 'Wait for the last hit. If blocked, adjust your punish timing and check spacing.',
  },
  es: {
    focusTag: 'Castigo al bloqueo',
    briefing: (opp, player) =>
      `Elige a ${opp} como rival. Graba cada ataque seguido de guardia y comprueba el indicador Punish con ${player}.`,
    winCondition: 'Completa tres castigos por ataque sin que el rival pueda bloquear.',
    low: 'Low',
    standing: 'De pie',
    recordAction: (opp, cmd) => `Graba a ${opp} haciendo ${cmd} y manteniendo atrás. Repite la grabación.`,
    guardAfter: 'Guard All tras atacar',
    midscreenClose: 'Midscreen, a corta distancia',
    objLow: (not, frames) => `Bloquea abajo y responde con ${not} (i${frames}).`,
    objStand: (not, frames) => `Bloquea de pie y responde con ${not} (i${frames}).`,
    tipLow: 'Suelta abajo y pulsa al levantarte. Comprueba que sale la versión WS.',
    tipStand: 'Espera al último impacto. Si te bloquean, ajusta el momento del castigo y revisa la distancia.',
  },
  ja: {
    focusTag: 'ガード反撃（確定反撃）',
    briefing: (opp, player) =>
      `対戦相手に${opp}を選択。各技の後にガードを記録し、${player}でPunish表示を確認しましょう。`,
    winCondition: '相手にガードされず、各技に対して3回連続で確定反撃を決める。',
    low: '下段',
    standing: '立ち',
    recordAction: (opp, cmd) => `${opp}に ${cmd} から後ろガードを記録して再生。`,
    guardAfter: '攻撃後に全ガード',
    midscreenClose: '中央・近距離',
    objLow: (not, frames) => `しゃがみガード後に ${not} (i${frames}) で反撃。`,
    objStand: (not, frames) => `立ちガード後に ${not} (i${frames}) で反撃。`,
    tipLow: '下入力を離して立ち途中に押します。WS技が出ているか確認しましょう。',
    tipStand: '最終段まで待ってから反撃。ガードされる場合はタイミングと間合いを調整。',
  },
  ko: {
    focusTag: '가드 딜레이 캐치',
    briefing: (opp, player) =>
      `상대로 ${opp}을(를) 선택하세요. 각 기술 후 가드를 녹화하고 ${player}로 Punish 표시를 확인하세요.`,
    winCondition: '상대가 막지 못하게 각 기술마다 3회 깔끔하게 딜레이 캐치 성공.',
    low: '하단',
    standing: '선 자세',
    recordAction: (opp, cmd) => `${opp}의 ${cmd} 후 뒤로 가드를 녹화하고 반복 재생하세요.`,
    guardAfter: '공격 후 전체 가드',
    midscreenClose: '필드 중앙, 근거리',
    objLow: (not, frames) => `앉아 가드 후 ${not} (i${frames})로 반격하세요.`,
    objStand: (not, frames) => `서서 가드 후 ${not} (i${frames})로 반격하세요.`,
    tipLow: '아래 입력을 놓고 일어나며 누르세요. WS 기술이 나가는지 확인하세요.',
    tipStand: '마지막 타격을 기다리세요. 막히면 반격 타이밍과 거리를 조절하세요.',
  },
  ur: {
    focusTag: 'بلاک پنشمنٹ',
    briefing: (opp, player) =>
      `مخالف کے طور پر ${opp} کو منتخب کریں۔ ہر حملے کے بعد گارڈ ریکارڈ کریں اور ${player} کے ساتھ Punish چیک کریں۔`,
    winCondition: 'مخالف کو بلاک کرنے دیے بغیر ہر حملے پر 3 صاف پنش مکمل کریں۔',
    low: 'لو',
    standing: 'کھڑے ہو کر',
    recordAction: (opp, cmd) => `${opp} سے ${cmd} کروا کر پیچھے گارڈ ریکارڈ کریں اور دہرائیں۔`,
    guardAfter: 'حملے کے بعد مکمل گارڈ',
    midscreenClose: 'درمیان، قریبی فاصلہ',
    objLow: (not, frames) => `نیچے بلاک کریں اور ${not} (i${frames}) سے جواب دیں۔`,
    objStand: (not, frames) => `کھڑے بلاک کریں اور ${not} (i${frames}) سے جواب دیں۔`,
    tipLow: 'نیچے کا بٹن چھوڑ کر اٹھتے وقت دبائیں اور چیک کریں کہ WS موو نکلے۔',
    tipStand: 'آخری ہٹ کا انتظار کریں۔ اگر بلاک ہو جائے تو ٹائمنگ اور فاصلہ ایڈجسٹ کریں۔',
  },
  ru: {
    focusTag: 'Наказание в блок',
    briefing: (opp, player) =>
      `Выберите ${opp} противником. Запишите каждый приём с блоком после него и проверьте индикатор Punish за ${player}.`,
    winCondition: 'Выполните 3 чистых наказания на каждый приём без блока со стороны бота.',
    low: 'Лоу',
    standing: 'Стоя',
    recordAction: (opp, cmd) => `Запишите ${cmd} за ${opp} с удержанием назад и повторите запись.`,
    guardAfter: 'Блок всего после атаки',
    midscreenClose: 'Центр арены, ближняя дистанция',
    objLow: (not, frames) => `Заблокируйте сидя и накажите через ${not} (i${frames}).`,
    objStand: (not, frames) => `Заблокируйте стоя и накажите через ${not} (i${frames}).`,
    tipLow: 'Отпустите вниз в нейтрал и нажмите на вставании. Проверьте, что выходит WS-версия.',
    tipStand: 'Дождитесь последнего удара. Если бот блокирует — скорректируйте тайминг и дистанцию.',
  },
  pt: {
    focusTag: 'Punição no Bloqueio',
    briefing: (opp, player) =>
      `Escolha ${opp} como rival. Grave cada golpe seguido de defesa e confirme o indicador Punish com ${player}.`,
    winCondition: 'Acerte três punições limpas por golpe sem deixar o boneco defender.',
    low: 'Baixo',
    standing: 'Em pé',
    recordAction: (opp, cmd) => `Grave ${opp} fazendo ${cmd} e segurando para trás. Repita a gravação.`,
    guardAfter: 'Defender Tudo após atacar',
    midscreenClose: 'Meio da tela, curta distância',
    objLow: (not, frames) => `Defenda agachado e responda com ${not} (i${frames}).`,
    objStand: (not, frames) => `Defenda em pé e responda com ${not} (i${frames}).`,
    tipLow: 'Solte baixo e aperte ao levantar. Confira se sai a versão WS.',
    tipStand: 'Espere o último hit. Se for defendido, ajuste o tempo da punição e a distância.',
  },
};

const COMBO_DOJO_TEXT: Record<
  LocaleId,
  {
    step1: (s: string) => string;
    step1Obj: (s: string) => string;
    chTip: string;
    step2: (n: string) => string;
    step2Obj: (not: string) => string;
    stepFinal: (name: string) => string;
    stepFinalObj: (src: string) => string;
    comboClass: (name: string) => string;
    comboBriefing: (src: string, name: string, fighter: string) => string;
    comboWin: (n: string) => string;
    wallTag: (diff: string) => string;
    comboTag: (diff: string) => string;
    microTitle: (title: string) => string;
    microWall: string;
    microLink: string;
    microExec: string;
    microBrief: (title: string, fighter: string) => string;
    microWin: (reps: string, not: string) => string;
    microObj: (not: string, reps: string) => string;
  }
> = {
  en: {
    step1: (s) => `Step 1 · Clean Starter (${s})`,
    step1Obj: (s) => `Land the starter (${s}) 3 clean times to lock in the combo entry.`,
    chTip: 'Enable Counter Hit (CH) in Practice Mode.',
    step2: (n) => `Step 2 · Link & Pickup (${n} steps)`,
    step2Obj: (not) => `Master the key transition (${not}) cleanly without mashing between hits.`,
    stepFinal: (name) => `Final Step · ${name}`,
    stepFinalObj: (src) => `Complete the route from ${src} three times and verify the combo hit counter.`,
    comboClass: (name) => `Combo Class: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `Progressive class from ${src} to master "${name}" step by step (starter → link → full combo) with ${fighter}.`,
    comboWin: (n) => `Complete all ${n} steps and land 3 clean reps of the full combo in Tekken 8.`,
    wallTag: (diff) => `Wall · ${diff}`,
    comboTag: (diff) => `Combo · ${diff}`,
    microTitle: (title) => `Luna Micro-Drill: ${title}`,
    microWall: 'Wall Link',
    microLink: 'Isolated Link',
    microExec: 'Isolated Execution',
    microBrief: (title, fighter) => `Isolated segment proposed by Luna AI to master "${title}" with ${fighter} right on the overlay.`,
    microWin: (reps, not) => `Land ${reps} clean reps of ${not}.`,
    microObj: (not, reps) => `Isolate only this part (${not}) and nail it ${reps} times in a row before returning to the full combo.`,
  },
  es: {
    step1: (s) => `Paso 1 · Starter Limpio (${s})`,
    step1Obj: (s) => `Clava el inicio (${s}) 3 veces limpias para asegurar la entrada del combo.`,
    chTip: 'Activa contraataque (CH) en el modo de práctica.',
    step2: (n) => `Paso 2 · Conexión y Pickup (${n} pasos)`,
    step2Obj: (not) => `Domina la transición crítica (${not}) sin aporrear entre pasos.`,
    stepFinal: (name) => `Paso Final · ${name}`,
    stepFinalObj: (src) => `Completa la ruta de ${src} tres veces y comprueba el contador de golpes.`,
    comboClass: (name) => `Clase de Combo: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `Clase progresiva creada desde ${src} para dominar "${name}" paso a paso (starter → conexión → combo completo) con ${fighter}.`,
    comboWin: (n) => `Completa los ${n} pasos y clava 3 repeticiones limpias del combo completo en Tekken 8.`,
    wallTag: (diff) => `Pared · ${diff}`,
    comboTag: (diff) => `Combo · ${diff}`,
    microTitle: (title) => `Micro-Drill Luna: ${title}`,
    microWall: 'Enlace en Muro',
    microLink: 'Enlace Aislado',
    microExec: 'Ejecución Aislada',
    microBrief: (title, fighter) => `Parte aislada propuesta por Luna AI para dominar "${title}" con ${fighter} directamente en el overlay.`,
    microWin: (reps, not) => `Clava ${reps} repeticiones limpias de ${not}.`,
    microObj: (not, reps) => `Aísla solo esta parte (${not}) y clávala ${reps} veces seguidas antes de volver al combo completo.`,
  },
  ja: {
    step1: (s) => `ステップ1 · 始動技 (${s})`,
    step1Obj: (s) => `始動技 (${s}) を3回きれいに当ててコンボの入口を安定させましょう。`,
    chTip: 'プラクティスモードでカウンターヒット (CH) をオンにしてください。',
    step2: (n) => `ステップ2 · つなぎと拾い (${n}手順)`,
    step2Obj: (not) => `重要なつなぎ (${not}) を連打せず正確なタイミングでつなげましょう。`,
    stepFinal: (name) => `最終ステップ · ${name}`,
    stepFinalObj: (src) => `${src}のルートを3回決めてヒット数を確認しましょう。`,
    comboClass: (name) => `コンボレッスン: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `${fighter}で「${name}」を段階的に習得するレッスン（始動 → 拾い → フルコンボ / ${src}）。`,
    comboWin: (n) => `全${n}ステップをクリアし、Tekken 8でフルコンボを3回成功させる。`,
    wallTag: (diff) => `壁 · ${diff}`,
    comboTag: (diff) => `コンボ · ${diff}`,
    microTitle: (title) => `Luna 部分練習: ${title}`,
    microWall: '壁パーツ練習',
    microLink: '部分つなぎ練習',
    microExec: '単発コマンド練習',
    microBrief: (title, fighter) => `Luna AIが提案した${fighter}の「${title}」オーバーレイ部分練習。`,
    microWin: (reps, not) => `${not} を ${reps}回きれいに成功させる。`,
    microObj: (not, reps) => `この部分 (${not}) だけを切り出して ${reps}回連続で成功させてからフルコンボに戻りましょう。`,
  },
  ko: {
    step1: (s) => `1단계 · 시동기 (${s})`,
    step1Obj: (s) => `시동기 (${s})를 3회 깔끔하게 맞춰 콤보 진입을 안정화하세요.`,
    chTip: '연습 모드에서 카운터 히트(CH)를 켜세요.',
    step2: (n) => `2단계 · 연결 및 건지기 (${n}단계)`,
    step2Obj: (not) => `핵심 연결 구간 (${not})을 연타하지 말고 정확한 타이밍으로 연결하세요.`,
    stepFinal: (name) => `최종 단계 · ${name}`,
    stepFinalObj: (src) => `${src} 루트를 3회 완성하고 히트 카운터를 확인하세요.`,
    comboClass: (name) => `콤보 클래스: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `${fighter}의 "${name}" 콤보를 단계별로 익히는 클래스 (시동 → 연결 → 풀콤보 / ${src}).`,
    comboWin: (n) => `${n}개 단계를 모두 완료하고 Tekken 8에서 풀콤보를 3회 깔끔하게 성공하세요.`,
    wallTag: (diff) => `벽 · ${diff}`,
    comboTag: (diff) => `콤보 · ${diff}`,
    microTitle: (title) => `Luna 집중 드릴: ${title}`,
    microWall: '벽 연결 집중',
    microLink: '구간 연결 집중',
    microExec: '단일 입력 집중',
    microBrief: (title, fighter) => `Luna AI가 제안한 ${fighter} "${title}" 오버레이 집중 구간 연습.`,
    microWin: (reps, not) => `${not} ${reps}회 깔끔하게 성공.`,
    microObj: (not, reps) => `이 구간(${not})만 분리해서 ${reps}회 연속 성공한 뒤 풀콤보로 돌아가세요.`,
  },
  ur: {
    step1: (s) => `مرحلہ 1 · کلین اسٹارٹر (${s})`,
    step1Obj: (s) => `کومبو شروع کرنے کے لیے اسٹارٹر (${s}) کو 3 مرتبہ صاف لگائیں۔`,
    chTip: 'Practice Mode میں Counter Hit (CH) آن کریں۔',
    step2: (n) => `مرحلہ 2 · لنک اور پک اپ (${n} اسٹیپس)`,
    step2Obj: (not) => `اہم لنک (${not}) کو بٹن میش کیے بغیر درست ٹائمنگ کے ساتھ جوڑیں۔`,
    stepFinal: (name) => `آخری مرحلہ · ${name}`,
    stepFinalObj: (src) => `${src} کا پورا روٹ 3 بار مکمل کریں اور ہٹ کاؤنٹر چیک کریں۔`,
    comboClass: (name) => `کومبو کلاس: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `${fighter} کے ساتھ "${name}" کو مرحلہ وار سیکھنے کی کلاس (${src})۔`,
    comboWin: (n) => `تمام ${n} مراحل مکمل کریں اور Tekken 8 میں مکمل کومبو 3 بار صاف لگائیں۔`,
    wallTag: (diff) => `دیوار · ${diff}`,
    comboTag: (diff) => `کومبو · ${diff}`,
    microTitle: (title) => `Luna مائیکرو ڈرل: ${title}`,
    microWall: 'وال لنک',
    microLink: 'الگ لنک مشق',
    microExec: 'الگ ایگزیکیوشن',
    microBrief: (title, fighter) => `Luna AI کی تجویز کردہ "${title}" کی اوورلے مشق (${fighter})۔`,
    microWin: (reps, not) => `${not} کی ${reps} صاف ریپس مکمل کریں۔`,
    microObj: (not, reps) => `صرف اس حصے (${not}) کو لگاتار ${reps} بار مکمل کریں، پھر پورا کومبو کریں۔`,
  },
  ru: {
    step1: (s) => `Шаг 1 · Чистый стартер (${s})`,
    step1Obj: (s) => `Выполните стартер (${s}) 3 раза чисто, чтобы закрепить вход в комбо.`,
    chTip: 'Включите Counter Hit (CH) в Practice Mode.',
    step2: (n) => `Шаг 2 · Связка и подхват (${n} шагов)`,
    step2Obj: (not) => `Отработайте ключевой переход (${not}) без мэша между ударами.`,
    stepFinal: (name) => `Финальный шаг · ${name}`,
    stepFinalObj: (src) => `Выполните полный маршрут (${src}) три раза и проверьте счётчик хитов.`,
    comboClass: (name) => `Урок комбо: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `Пошаговый урок (${src}) для освоения «${name}» за ${fighter} (стартер → связка → полное комбо).`,
    comboWin: (n) => `Пройдите все ${n} шага(ов) и чисто выполните полное комбо 3 раза в Tekken 8.`,
    wallTag: (diff) => `Стена · ${diff}`,
    comboTag: (diff) => `Комбо · ${diff}`,
    microTitle: (title) => `Микро-дрилл Luna: ${title}`,
    microWall: 'Связка у стены',
    microLink: 'Отдельная связка',
    microExec: 'Отдельный ввод',
    microBrief: (title, fighter) => `Изолированный участок от Luna AI для отработки «${title}» за ${fighter} на оверлее.`,
    microWin: (reps, not) => `Сделайте ${reps} чистых повторений ${not}.`,
    microObj: (not, reps) => `Отработайте только этот участок (${not}) ${reps} раз подряд, затем вернитесь к полному комбо.`,
  },
  pt: {
    step1: (s) => `Passo 1 · Starter Limpo (${s})`,
    step1Obj: (s) => `Acerte o starter (${s}) 3 vezes limpas para garantir a entrada do combo.`,
    chTip: 'Ative Counter Hit (CH) no Practice Mode.',
    step2: (n) => `Passo 2 · Conexão e Pickup (${n} passos)`,
    step2Obj: (not) => `Domine a transição crítica (${not}) sem apertar botões extras.`,
    stepFinal: (name) => `Passo Final · ${name}`,
    stepFinalObj: (src) => `Complete a rota de ${src} três vezes e confira o contador de hits.`,
    comboClass: (name) => `Aula de Combo: ${name}`,
    comboBriefing: (src, name, fighter) =>
      `Aula progressiva (${src}) para dominar "${name}" passo a passo com ${fighter}.`,
    comboWin: (n) => `Complete os ${n} passos e acerte 3 repetições limpas do combo completo no Tekken 8.`,
    wallTag: (diff) => `Parede · ${diff}`,
    comboTag: (diff) => `Combo · ${diff}`,
    microTitle: (title) => `Micro-Drill Luna: ${title}`,
    microWall: 'Link na Parede',
    microLink: 'Link Isolado',
    microExec: 'Execução Isolada',
    microBrief: (title, fighter) => `Trecho isolado pela Luna AI para dominar "${title}" com ${fighter} direto no overlay.`,
    microWin: (reps, not) => `Acerte ${reps} repetições limpas de ${not}.`,
    microObj: (not, reps) => `Isole só esta parte (${not}) e acerte ${reps} vezes seguidas antes de voltar ao combo inteiro.`,
  },
};

const EXTRA_GUIDE_TEMPLATES: Record<
  LocaleId,
  {
    structuredBrief: (fighter: string, source: string, range: string) => string;
    masterPillar: (move: string, meta: string, fighter: string) => string;
    practiceRoute: (starter: string, src?: string) => string;
    punish: (frames: string, damage: string) => string;
  }
> = {
  en: {
    structuredBrief: (f, src, range) => `${f} (${src}): structured training for ${range} with 100% verified community moves, punishers, and combos.`,
    masterPillar: (move, meta, f) => `Master ${move} (${meta}) as a core starter tool for ${f}.`,
    practiceRoute: (starter, src) => `Practice the ${starter} route from the front and confirm each link.${src ? ` (${src}).` : ''}`,
    punish: (i, d) => `i${i} punisher${d}.`,
  },
  es: {
    structuredBrief: (f, src, range) => `${f} (${src}): entrenamiento estructurado para ${range} con movimientos, castigos y combos 100% reales de la comunidad.`,
    masterPillar: (move, meta, f) => `Domina ${move} (${meta}) como pilar inicial de ${f}.`,
    practiceRoute: (starter, src) => `Practica la ruta de ${starter} de frente y confirma cada enlace.${src ? ` (${src}).` : ''}`,
    punish: (i, d) => `Castigo i${i}${d}.`,
  },
  ja: {
    structuredBrief: (f, src, range) => `${f} (${src}): ${range}向けの実戦的な主要技・確定反撃・コンボ練習。`,
    masterPillar: (move, meta, f) => `${f}の基本主力技として ${move} (${meta}) を習得しましょう。`,
    practiceRoute: (starter, src) => `正面から ${starter} のルートを練習し、各つなぎを確認しましょう。${src ? ` (${src})` : ''}`,
    punish: (i, d) => `i${i}の確定反撃${d}。`,
  },
  ko: {
    structuredBrief: (f, src, range) => `${f} (${src}): ${range} 구간을 위한 검증된 핵심 기술·딜레이 캐치·콤보 훈련.`,
    masterPillar: (move, meta, f) => `${f}의 기본 핵심 기술인 ${move} (${meta})를 익히세요.`,
    practiceRoute: (starter, src) => `정면에서 ${starter} 루트를 연습하고 각 연결을 확인하세요.${src ? ` (${src})` : ''}`,
    punish: (i, d) => `i${i} 딜레이 캐치${d}.`,
  },
  ur: {
    structuredBrief: (f, src, range) => `${f} (${src}): ${range} کے لیے کمیونٹی کے مستند مووز، پنشرز اور کومبوز کی منظم مشق۔`,
    masterPillar: (move, meta, f) => `${f} کے بنیادی ہتھیار کے طور پر ${move} (${meta}) پر مہارت حاصل کریں۔`,
    practiceRoute: (starter, src) => `سامنے سے ${starter} روٹ کی مشق کریں اور ہر لنک کی تصدیق کریں۔${src ? ` (${src})` : ''}`,
    punish: (i, d) => `i${i} پنش${d}۔`,
  },
  ru: {
    structuredBrief: (f, src, range) => `${f} (${src}): структурированная тренировка для ${range} с реальными приёмами, наказаниями и комбо сообщества.`,
    masterPillar: (move, meta, f) => `Освойте ${move} (${meta}) как базовый инструмент за ${f}.`,
    practiceRoute: (starter, src) => `Отработайте маршрут с ${starter} с фронта и проверьте каждую связку.${src ? ` (${src})` : ''}`,
    punish: (i, d) => `Наказание i${i}${d}.`,
  },
  pt: {
    structuredBrief: (f, src, range) => `${f} (${src}): treino estruturado para ${range} com golpes, punições e combos reais da comunidade.`,
    masterPillar: (move, meta, f) => `Domine ${move} (${meta}) como ferramenta base de ${f}.`,
    practiceRoute: (starter, src) => `Pratique a rota de ${starter} de frente e confirme cada link.${src ? ` (${src}).` : ''}`,
    punish: (i, d) => `Punição i${i}${d}.`,
  },
};

const PAUL_CURATED_I18N: Record<string, Partial<Record<LocaleId, string>>> = {
  'Lanzamiento desde Backsway · qcb+1+2': {
    en: 'Backsway Launch · qcb+1+2', ja: 'バックスウェイ始動 · qcb+1+2', ko: '백스웨이 시동 · qcb+1+2',
    ur: 'بیک سوے لانچ · qcb+1+2', ru: 'Лаунчер из Backsway · qcb+1+2', pt: 'Launch do Backsway · qcb+1+2',
  },
  'Recogida con qcf+1 · df+2': {
    en: 'qcf+1 Pickup · df+2', ja: 'qcf+1拾い · df+2', ko: 'qcf+1 건지기 · df+2',
    ur: 'qcf+1 پک اپ · df+2', ru: 'Подхват через qcf+1 · df+2', pt: 'Pickup com qcf+1 · df+2',
  },
  'Contraataque · CH qcb+4': {
    en: 'Counter Hit · CH qcb+4', ja: 'カウンターヒット · CH qcb+4', ko: '카운터 히트 · CH qcb+4',
    ur: 'کاؤنٹر ہٹ · CH qcb+4', ru: 'Контр-хит · CH qcb+4', pt: 'Counter Hit · CH qcb+4',
  },
  'Contraataque con qcb+4': {
    en: 'Counter Hit with qcb+4', ja: 'qcb+4カウンター始動', ko: 'qcb+4 카운터 시동',
    ur: 'qcb+4 کاؤنٹر ہٹ', ru: 'Контр-хит с qcb+4', pt: 'Counter Hit com qcb+4',
  },
  'Heat situacional · df+2': {
    en: 'Situational Heat · df+2', ja: '状況限定Heat · df+2', ko: '상황별 Heat · df+2',
    ur: 'مخصوص Heat روٹ · df+2', ru: 'Ситуативный Heat · df+2', pt: 'Heat Situacional · df+2',
  },
  'Pared con Backsway · 3,2~b': {
    en: 'Backsway Wall Combo · 3,2~b', ja: '壁バックスウェイ · 3,2~b', ko: '벽 백스웨이 · 3,2~b',
    ur: 'وال بیک سوے · 3,2~b', ru: 'Стена с Backsway · 3,2~b', pt: 'Parede com Backsway · 3,2~b',
  },
  'Pared con hombro · 3,2': {
    en: 'Shoulder Wall Combo · 3,2', ja: '壁ショルダー締め · 3,2', ko: '벽 숄더 마무리 · 3,2',
    ur: 'وال شولڈر کومبو · 3,2', ru: 'Стена с плечом · 3,2', pt: 'Parede com Ombro · 3,2',
  },
  'Deep Dive y ataques con seguimiento': {
    en: 'Deep Dive & Follow-up Hits', ja: 'ディープダイブと追撃', ko: '딥 다이브 및 후속타',
    ur: 'ڈیپ ڈائیو اور فالو اپ حملے', ru: 'Deep Dive и добивания', pt: 'Deep Dive e Golpes de Seguimento',
  },
  'Recogida avanzada y Tornado': {
    en: 'Advanced Pickup & Tornado', ja: '上級拾いとTornado', ko: '고급 건지기 및 Tornado',
    ur: 'ایڈوانسڈ پک اپ اور Tornado', ru: 'Продвинутый подхват и Tornado', pt: 'Pickup Avançado e Tornado',
  },
  'Recogida con ws+3': {
    en: 'ws+3 Pickup', ja: 'ws+3拾い', ko: 'ws+3 건지기',
    ur: 'ws+3 پک اپ', ru: 'Подхват через ws+3', pt: 'Pickup com ws+3',
  },
  'Recogida y Deep Dive': {
    en: 'Pickup & Deep Dive', ja: '拾いからDeep Dive', ko: '건지기 후 Deep Dive',
    ur: 'پک اپ اور Deep Dive', ru: 'Подхват и Deep Dive', pt: 'Pickup e Deep Dive',
  },
  'Activa contraataque. Practica en el centro y comprueba el contador de golpes.': {
    en: 'Turn on Counter Hit. Practice midscreen and check the hit counter.',
    ja: 'カウンターヒットをオンにして中央で練習し、ヒット数を確認しましょう。',
    ko: '카운터 히트를 켜고 중앙에서 연습하며 히트 카운터를 확인하세요.',
    ur: 'Counter Hit آن کریں، درمیان میں مشق کریں اور ہٹ کاؤنٹر چیک کریں۔',
    ru: 'Включите Counter Hit, тренируйте в центре арены и следите за счётчиком хитов.',
    pt: 'Ative Counter Hit, pratique no meio da tela e confira o contador de hits.',
  },
  'Activa el modo Heat con ventaja enorme (+17g) para forzar tu mixup.': {
    en: 'Activate Heat with huge advantage (+17g) to force your mixup.',
    ja: '大きな有利 (+17g) でHeatを発動し、二択を仕掛けましょう。',
    ko: '큰 이득(+17g)으로 Heat를 발동해 이지선다를 강요하세요.',
    ur: 'بڑے فائدے (+17g) کے ساتھ Heat آن کریں اور مکس اپ لگائیں۔',
    ru: 'Активируйте Heat с огромным плюсом (+17g), чтобы навязать миксап.',
    pt: 'Ative o Heat com grande vantagem (+17g) para forçar seu mixup.',
  },
  'Al levantarte tras bloquear un low -13, castiga con ws+3,2 para derribar.': {
    en: 'While rising after blocking a -13 low, punish with ws+3,2 for a knockdown.',
    ja: '-13の下段をガード後、立ち途中に ws+3,2 で反撃してダウンを奪いましょう。',
    ko: '-13 하단 가드 후 기상하며 ws+3,2로 반격해 다운시키세요.',
    ur: '-13 لو بلاک کرنے کے بعد اٹھتے ہوئے ws+3,2 سے ناک ڈاؤن پنش کریں۔',
    ru: 'На вставании после блока лоу -13 накажите через ws+3,2 с нокдауном.',
    pt: 'Ao levantar após defender um low -13, puna com ws+3,2 para derrubar.',
  },
  'Castiga de cerca con b+3 y enlaza 3,2 dos veces.': {
    en: 'Punish up close with b+3 and link 3,2 twice.',
    ja: '至近距離で b+3 を確定させ、3,2 を2回つなげます。',
    ko: '근거리에서 b+3로 반격한 뒤 3,2를 두 번 연결하세요.',
    ur: 'قریب سے b+3 سے پنش کریں اور 3,2 دو مرتبہ جوڑیں۔',
    ru: 'Накажите вблизи через b+3 и дважды свяжите 3,2.',
    pt: 'Puna de perto com b+3 e conecte 3,2 duas vezes.',
  },
  'Con Heat disponible pulsa 2+3 para Heat Burst.': {
    en: 'With Heat available, press 2+3 for Heat Burst.',
    ja: 'Heat発動可能時に 2+3 でHeat Burstを出します。',
    ko: 'Heat 사용 가능 시 2+3을 눌러 Heat Burst를 발동하세요.',
    ur: 'Heat دستیاب ہونے پر 2+3 دبا کر Heat Burst کریں۔',
    ru: 'При доступном Heat нажмите 2+3 для Heat Burst.',
    pt: 'Com Heat disponível, aperte 2+3 para Heat Burst.',
  },
  'El backdash limpio antes de qcf+2 convierte el espacio en tu mejor arma.': {
    en: 'A clean backdash before qcf+2 turns spacing into your best weapon.',
    ja: 'qcf+2 前のきれいなバックダッシュで間合いを最大の武器にしましょう。',
    ko: 'qcf+2 전 깔끔한 백대시로 거리 조절을 최고의 무기로 만드세요.',
    ur: 'qcf+2 سے پہلے صاف بیک ڈیش فاصلے کو آپ کا بہترین ہتھیار بنا دیتا ہے۔',
    ru: 'Чистый бэкдэш перед qcf+2 превращает дистанцию в ваше главное оружие.',
    pt: 'Um backdash limpo antes de qcf+2 transforma o espaçamento na sua melhor arma.',
  },
  'En Gold Ranks nadie regala rondas gratis. Optimiza cada wall splat con el legendario cancel de backsway a Deathfist para robar rondas con 2 aciertos.': {
    en: 'In Gold Ranks nobody gives away free rounds. Optimize every wall splat with Paul’s signature backsway-cancel Deathfist to steal rounds in 2 hits.',
    ja: 'ゴールド帯では簡単にラウンドは取れません。壁やられからバックスウェイキャンセル崩拳を極めて2回の読み合いで奪い切りましょう。',
    ko: '골드 랭크에서는 공짜 라운드가 없습니다. 벽 꽝마다 백스웨이 캔슬 붕권을 최적화해 두 번의 적중으로 라운드를 가져오세요.',
    ur: 'گولڈ رینکس میں کوئی مفت راؤنڈ نہیں دیتا۔ ہر وال اسپلیٹ پر بیک سوے کینسل ڈیتھ فسٹ سے کم ہٹس میں راؤنڈ جیتیں۔',
    ru: 'На золотых рангах раунды не дарят. Оптимизируйте каждый Wall Splat через отмену Backsway в Deathfist.',
    pt: 'Nos ranks Ouro ninguém dá rounds de graça. Otimize cada wall splat com o backsway-cancel para Deathfist.',
  },
  'En rangos Teal todo el mundo aporrea strings inseguros. Castiga con 1,2 y b+1,2 y empieza a meter miedo pegado con Demoman (d+4,2,1+2).': {
    en: 'In Teal Ranks everyone mashes unsafe strings. Punish with 1,2 and b+1,2, then build up-close threat with Demoman (d+4,2,1+2).',
    ja: '青緑帯では隙の大きい連携が多用されます。1,2 や b+1,2 で反撃し、密着から瓦割り (d+4,2,1+2) でプレッシャーをかけましょう。',
    ko: '틸 랭크에서는 불리한 연계를 남발합니다. 1,2와 b+1,2로 반격하고 근거리에서 데모맨(d+4,2,1+2)으로 압박하세요.',
    ur: 'ٹیل رینکس میں کھلاڑی غیر محفوظ اسٹرنگز میش کرتے ہیں۔ 1,2 اور b+1,2 سے پنش کریں اور قریب سے Demoman (d+4,2,1+2) لگائیں۔',
    ru: 'На рангах Teal часто спамят небезопасные серии. Наказывайте через 1,2 и b+1,2, затем давите вблизи через Demoman (d+4,2,1+2).',
    pt: 'Nos ranks Teal todo mundo abusa de strings inseguras. Puna com 1,2 e b+1,2 e pressione de perto com Demoman (d+4,2,1+2).',
  },
  'Gira d, df, f y pulsa 2 al llegar adelante para hacer Deathfist.': {
    en: 'Roll d, df, f and press 2 as you reach forward for Deathfist.',
    ja: 'd, df, f と波動コマンドを入力し、前で 2 を押して崩拳を出します。',
    ko: 'd, df, f로 돌리고 앞 입력에 맞춰 2를 눌러 붕권(Deathfist)을 내세요.',
    ur: 'd, df, f گھمائیں اور آگے پہنچتے ہی Deathfist کے لیے 2 دبائیں۔',
    ru: 'Прокрутите d, df, f и нажмите 2 на вперёд для Deathfist.',
    pt: 'Gire d, df, f e aperte 2 ao chegar em frente para sair o Deathfist.',
  },
  'Haz un avance muy corto con f,f y empieza enseguida el giro de Deathfist.': {
    en: 'Do a quick microdash with f,f and immediately roll into Deathfist.',
    ja: 'f,f で小さくステップし、すぐに崩拳の波動コマンドを入力します。',
    ko: 'f,f로 짧게 대시한 뒤 바로 붕권 커맨드를 입력하세요.',
    ur: 'f,f سے مختصر ڈیش کریں اور فوراً Deathfist کا موشن گھمائیں۔',
    ru: 'Сделайте короткий микродэш f,f и сразу введите Deathfist.',
    pt: 'Faça um microdash curto com f,f e já emende o giro do Deathfist.',
  },
  'Lanza con df+2 y enlaza el Tornado sin cancelar Backsway.': {
    en: 'Launch with df+2 and link into Tornado without Backsway cancel.',
    ja: 'df+2 で浮かせ、バックスウェイキャンセルなしでTornadoまでつなぎます。',
    ko: 'df+2로 띄운 뒤 백스웨이 캔슬 없이 Tornado까지 연결하세요.',
    ur: 'df+2 سے لانچ کریں اور بغیر بیک سوے کینسل کے Tornado تک جوڑیں۔',
    ru: 'Запустите с df+2 и выйдите на Tornado без отмены Backsway.',
    pt: 'Lance com df+2 e conecte o Tornado sem cancelar o Backsway.',
  },
  'Marca bien d → db → b+4. Si lo bloquean sigues siendo +1 para presionar.': {
    en: 'Input d → db → b+4 cleanly. Even on block you remain +1 to keep pressure.',
    ja: 'd → db → b+4 を正確に入力。ガードされても +1 有利で攻め続けられます。',
    ko: 'd → db → b+4를 정확히 입력하세요. 막혀도 +1 이득으로 압박을 이어갑니다.',
    ur: 'd → db → b+4 صاف ان پٹ کریں۔ بلاک ہونے پر بھی آپ +1 فائدے میں رہتے ہیں۔',
    ru: 'Чётко введите d → db → b+4. Даже в блок вы остаётесь +1 для давления.',
    pt: 'Faça d → db → b+4 limpo. Mesmo defendido você fica +1 para manter pressão.',
  },
  'Marca bien la diagonal abajo-adelante y pulsa 2 justo al cerrarla.': {
    en: 'Hold down-forward cleanly and press 2 right on the diagonal.',
    ja: '斜め下前 (df) をしっかり入れて同時に 2 を押します。',
    ko: '아래-앞 대각선(df)을 정확히 누르며 2를 동시에 입력하세요.',
    ur: 'نیچے-آگے کی ڈائگنل (df) صاف رکھیں اور ساتھ ہی 2 دبائیں۔',
    ru: 'Чётко зажмите диагональ вниз-вперёд (df) и одновременно нажмите 2.',
    pt: 'Marque bem a diagonal baixo-frente (df) e aperte 2 junto.',
  },
  'Practica el timing exacto del enlace df+2 > qcf+1 hasta sacarlo 3 veces limpias.': {
    en: 'Practice the exact timing of df+2 > qcf+1 until you land it 3 clean times.',
    ja: 'df+2 > qcf+1 の正確なタイミングを3回連続成功するまで練習しましょう。',
    ko: 'df+2 > qcf+1 연결의 정확한 타이밍을 3회 깔끔하게 성공할 때까지 연습하세요.',
    ur: 'df+2 > qcf+1 لنک کی درست ٹائمنگ 3 مرتبہ صاف لگنے تک مشق کریں۔',
    ru: 'Отработайте точный тайминг связки df+2 > qcf+1 до 3 чистых повторений.',
    pt: 'Pratique o timing exato do link df+2 > qcf+1 até acertar 3 vezes limpas.',
  },
  'Practica en el centro y comprueba el contador de golpes.': {
    en: 'Practice midscreen and verify the hit counter.',
    ja: 'ステージ中央で練習し、ヒット数を確認しましょう。',
    ko: '중앙에서 연습하며 히트 카운터를 확인하세요.',
    ur: 'درمیان میں مشق کریں اور ہٹ کاؤنٹر چیک کریں۔',
    ru: 'Тренируйте в центре арены и проверяйте счётчик хитов.',
    pt: 'Pratique no meio da tela e confira o contador de hits.',
  },
  'Suelta la diagonal del lanzamiento y pulsa 4 en neutro.': {
    en: 'Release the launcher diagonal and press neutral 4.',
    ja: '始動の方向キーを離し、ニュートラルで 4 を押します。',
    ko: '시동기 방향키를 놓고 중립 상태에서 4를 누르세요.',
    ur: 'لانچر کی ڈائگنل چھوڑیں اور نیوٹرل میں 4 دبائیں۔',
    ru: 'Отпустите диагональ лаунчера и нажмите 4 в нейтрале.',
    pt: 'Solte a diagonal do launcher e aperte 4 em neutro.',
  },
  'Tras DPD.1 haz un miniavance con f,f y gira d, df, f+2 para que Deathfist conecte de cerca.': {
    en: 'After DPD.1, do a short microdash (f,f) and roll d, df, f+2 so Deathfist connects cleanly.',
    ja: 'DPD.1 の後に小さく f,f ステップし、d, df, f+2 で崩拳を密着ヒットさせます。',
    ko: 'DPD.1 후 짧게 f,f 대시하고 d, df, f+2로 붕권을 깔끔하게 맞추세요.',
    ur: 'DPD.1 کے بعد مختصر f,f ڈیش کریں اور d, df, f+2 سے Deathfist جوڑیں۔',
    ru: 'После DPD.1 сделайте короткий дэш f,f и введите d, df, f+2, чтобы Deathfist попал вблизи.',
    pt: 'Após DPD.1, faça um microdash com f,f e gire d, df, f+2 para o Deathfist conectar limpo.',
  },
  'Tras df+2 enlaza qcf+1, df+4 y 2 antes de avanzar para el Tornado.': {
    en: 'After df+2, link qcf+1, df+4, and 2 before dashing into Tornado.',
    ja: 'df+2 の後に qcf+1 → df+4 → 2 をつないでからダッシュしてTornadoへ。',
    ko: 'df+2 후 qcf+1, df+4, 2를 연결한 뒤 대시해 Tornado로 이어가세요.',
    ur: 'df+2 کے بعد Tornado کے لیے ڈیش کرنے سے پہلے qcf+1، df+4 اور 2 جوڑیں۔',
    ru: 'После df+2 свяжите qcf+1, df+4 и 2 перед дэшем в Tornado.',
    pt: 'Após df+2, conecte qcf+1, df+4 e 2 antes de avançar para o Tornado.',
  },
  'Tras df+2 pulsa 4 en neutro, df+4 y 3,2~b~df para entrar en Deep Dive.': {
    en: 'After df+2, press neutral 4, df+4, and 3,2~b~df to enter Deep Dive.',
    ja: 'df+2 の後に立ち 4 → df+4 → 3,2~b~df でDeep Diveへ移行します。',
    ko: 'df+2 후 중립 4, df+4, 3,2~b~df로 Deep Dive에 진입하세요.',
    ur: 'df+2 کے بعد نیوٹرل 4، df+4 اور 3,2~b~df سے Deep Dive میں داخل ہوں۔',
    ru: 'После df+2 нажмите 4 в нейтрале, df+4 и 3,2~b~df для входа в Deep Dive.',
    pt: 'Após df+2, aperte 4 em neutro, df+4 e 3,2~b~df para entrar em Deep Dive.',
  },
  'Tras f,f+4 vuelve a neutro y pulsa 3 mientras Paul se levanta.': {
    en: 'After f,f+4, return to neutral and press 3 while Paul is rising.',
    ja: 'f,f+4 の後にニュートラルへ戻し、立ち上がり際に 3 を押します。',
    ko: 'f,f+4 후 중립으로 돌아가 폴이 일어날 때 3을 누르세요.',
    ur: 'f,f+4 کے بعد نیوٹرل پر آئیں اور پال کے اٹھتے وقت 3 دبائیں۔',
    ru: 'После f,f+4 вернитесь в нейтрал и нажмите 3 на вставании Пола.',
    pt: 'Após f,f+4, volte ao neutro e aperte 3 enquanto Paul levanta.',
  },
  'Usa qcb+4 contra pasos laterales y consigue el Tornado con DPD.2,1.': {
    en: 'Use qcb+4 against sidesteps and take the Tornado with DPD.2,1.',
    ja: '横移動対策に qcb+4 を使い、DPD.2,1 でTornadoを取ります。',
    ko: '횡이동 견제로 qcb+4를 쓰고 DPD.2,1로 Tornado를 넣으세요.',
    ur: 'سائیڈ اسٹیپ کے خلاف qcb+4 استعمال کریں اور DPD.2,1 سے Tornado لیں۔',
    ru: 'Используйте qcb+4 против сайдстепов и берите Tornado через DPD.2,1.',
    pt: 'Use qcb+4 contra sidesteps e pegue o Tornado com DPD.2,1.',
  },
};

export function trContent(text: string | undefined | null, dict: GuideDict, locale?: LocaleId): string {
  if (!text) return '';
  const trimmed = text.trim();
  const curated = locale ? PAUL_CURATED_I18N[trimmed]?.[locale] : undefined;
  if (curated) return curated;
  const direct = dict[trimmed];
  if (direct) return direct;
  if (locale) {
    const ext = EXTRA_GUIDE_TEMPLATES[locale];
    let m = trimmed.match(/^(.+?) \((.+)\): entrenamiento estructurado para (.+?) con movimientos, castigos y combos 100% reales de la comunidad\.$/);
    if (m) return ext.structuredBrief(m[1], m[2], m[3]);
    m = trimmed.match(/^Domina (.+?) \((.+)\) como pilar inicial de (.+?)\.$/);
    if (m) return ext.masterPillar(m[1], m[2], m[3]);
    m = trimmed.match(/^Practica la ruta de (.+?) de frente y confirma cada enlace\.(?: \((.+)\)\.)?$/);
    if (m) return ext.practiceRoute(m[1], m[2]);
    m = trimmed.match(/^Castigo (?:oficial )?i(\d+)( \([^)]* dmg\))?\.$/);
    if (m) return ext.punish(m[1], m[2] ?? '');
  }
  return text;
}

function translateDynamicSessionString(text: string, locale: LocaleId, dict: GuideDict): string {
  const fromContent = trContent(text, dict, locale);
  if (fromContent !== text) return fromContent;

  const am = ANTI_MATCHUP_TEXT[locale];
  if (text === 'Castigo al bloqueo') return am.focusTag;
  if (text === 'Completa tres castigos por ataque sin que el rival pueda bloquear.') return am.winCondition;
  if (text === 'Guard All tras atacar') return am.guardAfter;
  if (text === 'Midscreen, a corta distancia') return am.midscreenClose;
  if (text === 'Suelta abajo y pulsa al levantarte. Comprueba que sale la versión WS.') return am.tipLow;
  if (text === 'Espera al último impacto. Si te bloquean, ajusta el momento del castigo y revisa la distancia.') return am.tipStand;

  let m = text.match(/^Elige a (.+) como rival\. Graba cada ataque seguido de guardia y comprueba el indicador Punish con (.+)\.$/);
  if (m) return am.briefing(m[1], m[2]);

  m = text.match(/^Graba a (.+) haciendo (.+) y manteniendo atrás\. Repite la grabación\.$/);
  if (m) return am.recordAction(m[1], m[2]);

  m = text.match(/^(Low|De pie) · (.+)$/);
  if (m) return `${m[1] === 'Low' ? am.low : am.standing} · ${m[2]}`;

  m = text.match(/^(Bloquea abajo|Bloquea de pie) y responde con (.+) \(i(\d+)\)\.$/);
  if (m) return m[1] === 'Bloquea abajo' ? am.objLow(m[2], m[3]) : am.objStand(m[2], m[3]);

  // Combo Dojo & Luna Micro-Drill dynamic templates (covers all 518 combos across all 43 fighters)
  const cd = COMBO_DOJO_TEXT[locale];
  if (text === 'Activa contraataque (CH) en el modo de práctica.') return cd.chTip;
  if (text === 'Enlace en Muro') return cd.microWall;
  if (text === 'Enlace Aislado') return cd.microLink;
  if (text === 'Ejecución Aislada') return cd.microExec;

  m = text.match(/^Paso 1 · Starter Limpio \((.+)\)$/);
  if (m) return cd.step1(m[1]);
  m = text.match(/^Clava el inicio \((.+)\) 3 veces limpias para asegurar la entrada del combo\.$/);
  if (m) return cd.step1Obj(m[1]);
  m = text.match(/^Paso 2 · Conexión y Pickup \((\d+) pasos\)$/);
  if (m) return cd.step2(m[1]);
  m = text.match(/^Domina la transición crítica \((.+)\) sin aporrear entre pasos\.$/);
  if (m) return cd.step2Obj(m[1]);
  m = text.match(/^Paso Final · (.+)$/);
  if (m) return cd.stepFinal(trContent(m[1], dict, locale));
  m = text.match(/^Completa la ruta de (.+) tres veces y comprueba el contador de golpes\.$/);
  if (m) return cd.stepFinalObj(m[1]);
  m = text.match(/^Clase de Combo: (.+)$/);
  if (m) return cd.comboClass(trContent(m[1], dict, locale));
  m = text.match(/^Clase progresiva creada desde (.+) para dominar "(.+)" paso a paso \(starter → conexión → combo completo\) con (.+)\.$/);
  if (m) return cd.comboBriefing(m[1], trContent(m[2], dict, locale), m[3]);
  m = text.match(/^Completa los (\d+) pasos y clava 3 repeticiones limpias del combo completo en Tekken 8\.$/);
  if (m) return cd.comboWin(m[1]);
  m = text.match(/^(Pared|Combo) · (.+)$/);
  if (m) return m[1] === 'Pared' ? cd.wallTag(m[2]) : cd.comboTag(m[2]);
  m = text.match(/^Micro-Drill Luna: (.+)$/);
  if (m) return cd.microTitle(trContent(m[1], dict, locale));
  m = text.match(/^Parte aislada propuesta por Luna AI para dominar "(.+)" con (.+) directamente en el overlay\.$/);
  if (m) return cd.microBrief(trContent(m[1], dict, locale), m[2]);
  m = text.match(/^Clava (\d+) repeticiones limpias de (.+)\.$/);
  if (m) return cd.microWin(m[1], m[2]);
  m = text.match(/^Aísla solo esta parte \((.+)\) y clávala (\d+) veces seguidas antes de volver al combo completo\.$/);
  if (m) return cd.microObj(m[1], m[2]);

  return text;
}

export function localizeComboRoute(combo: ComboRoute, dict: GuideDict, locale?: LocaleId): ComboRoute {
  return {
    ...combo,
    name: trContent(combo.name, dict, locale),
    damageNote: combo.damageNote ? trContent(combo.damageNote, dict, locale) : combo.damageNote,
    whyUseIt: trContent(combo.whyUseIt, dict, locale),
    commonMistakes: combo.commonMistakes.map((m) => trContent(m, dict, locale)),
    segments: combo.segments.map((seg) => ({
      ...seg,
      label: trContent(seg.label, dict, locale),
      tip: trContent(seg.tip, dict, locale),
    })),
  };
}

export function localizeCharacterGuide(guide: CharacterGuide, dict: GuideDict, locale?: LocaleId): CharacterGuide {
  if (!locale && (!dict || Object.keys(dict).length === 0)) return guide;
  return {
    ...guide,
    archetype: trContent(guide.archetype, dict, locale),
    summary: trContent(guide.summary, dict, locale),
    sidestepHint: guide.sidestepHint ? trContent(guide.sidestepHint, dict, locale) : guide.sidestepHint,
    strengths: guide.strengths.map((s) => trContent(s, dict, locale)),
    weaknesses: guide.weaknesses.map((w) => trContent(w, dict, locale)),
    heatTips: guide.heatTips?.map((t) => trContent(t, dict, locale)),
    gameplan: guide.gameplan.map((g) => trContent(g, dict, locale)),
    defensiveTips: guide.defensiveTips?.map((d) => ({
      title: trContent(d.title, dict, locale),
      description: trContent(d.description, dict, locale),
    })),
    knowledgeChecks: guide.knowledgeChecks?.map((k) => ({
      ...k,
      description: trContent(k.description, dict, locale),
    })),
    defensiveMoves: guide.defensiveMoves?.map((d) => ({
      ...d,
      description: trContent(d.description, dict, locale),
    })),
    keyMoves: guide.keyMoves.map((m) => ({
      ...m,
      purpose: trContent(m.purpose, dict, locale),
      tip: trContent(m.tip, dict, locale),
    })),
    punishers: guide.punishers.map((p) => ({
      ...p,
      notes: trContent(p.notes, dict, locale),
    })),
    combos: guide.combos.map((c) => localizeComboRoute(c, dict, locale)),
    tutorial: guide.tutorial.map((step) => ({
      ...step,
      title: trContent(step.title, dict, locale),
      explanation: trContent(step.explanation, dict, locale),
      whyItMatters: trContent(step.whyItMatters, dict, locale),
      practiceSetup: trContent(step.practiceSetup, dict, locale),
      commonMistake: trContent(step.commonMistake, dict, locale),
    })),
  };
}

type DummySetup = SessionScenario['dummySetup'];
/** A scenario ready to show, with the setup for the automation next to the translated one. */
export type LocalizedScenario = SessionScenario & { rawDummySetup?: DummySetup };

/**
 * Setup in the English keywords the Tekken 8 automation reads, never in the player's language.
 * Sessions already define it that way, except Anti-Matchup ones: those are written in Spanish.
 */
export function getRawDummySetup(scenario: LocalizedScenario): DummySetup {
  if (scenario.rawDummySetup) return scenario.rawDummySetup;
  const { action, guard, position } = scenario.dummySetup;
  const english = (text: string) => translateDynamicSessionString(text, 'en', {});
  return { ...scenario.dummySetup, action: english(action), guard: english(guard), position: english(position) };
}

function localizeScenario(sc: LocalizedScenario, locale: LocaleId, dict: GuideDict): LocalizedScenario {
  return {
    ...sc,
    rawDummySetup: getRawDummySetup(sc),
    title: translateDynamicSessionString(sc.title, locale, dict),
    objective: translateDynamicSessionString(sc.objective, locale, dict),
    coachTip: translateDynamicSessionString(sc.coachTip, locale, dict),
    dummySetup: {
      ...sc.dummySetup,
      action: translateDynamicSessionString(sc.dummySetup.action, locale, dict),
      guard: translateDynamicSessionString(sc.dummySetup.guard, locale, dict),
      position: translateDynamicSessionString(sc.dummySetup.position, locale, dict),
    },
  };
}

export function localizeSessionPlan(
  plan: CoachingSessionPlan,
  locale: LocaleId,
  dict: GuideDict
): CoachingSessionPlan {
  return {
    ...plan,
    title: translateDynamicSessionString(plan.title, locale, dict),
    focusTag: translateDynamicSessionString(plan.focusTag, locale, dict),
    rankRangeLabel: translateDynamicSessionString(plan.rankRangeLabel, locale, dict),
    briefing: translateDynamicSessionString(plan.briefing, locale, dict),
    winCondition: translateDynamicSessionString(plan.winCondition, locale, dict),
    scenarios: plan.scenarios.map((sc) => localizeScenario(sc, locale, dict)),
  };
}

export function localizeActiveSessionState(
  state: ActiveSessionState | null,
  locale: LocaleId,
  dict: GuideDict
): ActiveSessionState | null {
  if (!state) return null;
  return {
    ...state,
    session: localizeSessionPlan(state.session, locale, dict),
  };
}

export function localizeMatchupReport(report: MatchupReport, dict: GuideDict, locale?: LocaleId): MatchupReport {
  if (!locale && (!dict || Object.keys(dict).length === 0)) return report;
  return {
    ...report,
    sidestepHint: report.sidestepHint ? trContent(report.sidestepHint, dict, locale) : report.sidestepHint,
    defensiveTips: report.defensiveTips.map((d) => ({
      title: trContent(d.title, dict, locale),
      description: trContent(d.description, dict, locale),
    })),
    knowledgeChecks: report.knowledgeChecks.map((k) => ({
      ...k,
      description: trContent(k.description, dict, locale),
    })),
    duckableHighs: report.duckableHighs.map((h) => ({
      ...h,
      description: trContent(h.description, dict, locale),
      punisher: h.punisher ? { ...h.punisher, notes: trContent(h.punisher.notes, dict, locale) } : null,
    })),
    punishMatrix: {
      standing: report.punishMatrix.standing.map((p) => ({
        ...p,
        punisher: { ...p.punisher, notes: trContent(p.punisher.notes, dict, locale) },
      })),
      crouching: report.punishMatrix.crouching.map((p) => ({
        ...p,
        punisher: { ...p.punisher, notes: trContent(p.punisher.notes, dict, locale) },
      })),
    },
  };
}
