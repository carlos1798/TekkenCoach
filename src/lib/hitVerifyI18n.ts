import type { LanguageId } from '../../shared/types';
import { interpolate, isolateLtr, LOCALE_META } from '../i18n/translate';

const en = {
  title: 'Hits on the dummy',
  hud: 'HUD ✓',
  hudHint: 'Attack Info is synced. Green means that the hit really connected.',
  inputs: 'Inputs only',
  inputsHint: 'The HUD is off. Your buttons are checked, but no hit can be confirmed. Show Attack Info in Practice Mode.',
  connected: 'Connected',
  partial: 'Partial',
  input_only: 'Input OK · No hit',
  noHitDue: 'Input OK',
  dropped: 'Dropped',
  droppedInputOk: 'Input OK · Dropped',
  blocked: 'Blocked',
  reset: 'Reset',
  current: 'Next',
  pending: 'Pending',
  chip: '{move}: {state}. Hits {connected}/{expected}, damage {damage}.',
};

export type HitVerifyKey = keyof typeof en;
type HitVerifyDictionary = Record<HitVerifyKey, string>;

const es: HitVerifyDictionary = {
  title: 'Golpes en el muñeco',
  hud: 'HUD ✓',
  hudHint: 'Attack Info está sincronizado. Verde significa que el golpe conectó de verdad.',
  inputs: 'Solo inputs',
  inputsHint: 'El HUD está apagado. Se comprueban tus botones, pero no se puede confirmar ningún golpe. Muestra Attack Info en el modo práctica.',
  connected: 'Conectó',
  partial: 'Parcial',
  input_only: 'Input OK · Sin golpe',
  noHitDue: 'Input OK',
  dropped: 'Drop',
  droppedInputOk: 'Input OK · Drop',
  blocked: 'Bloqueado',
  reset: 'Reset',
  current: 'Siguiente',
  pending: 'Pendiente',
  chip: '{move}: {state}. Golpes {connected}/{expected}, daño {damage}.',
};

const ja: HitVerifyDictionary = {
  title: 'ダミーへのヒット',
  hud: 'HUD ✓',
  hudHint: 'Attack Info と同期中です。緑は技が実際にヒットしたことを示します。',
  inputs: '入力のみ',
  inputsHint: 'HUDがオフです。ボタン入力は確認できますが、ヒットは確認できません。プラクティスで Attack Info を表示してください。',
  connected: 'ヒット',
  partial: '一部ヒット',
  input_only: '入力OK・ヒットなし',
  noHitDue: '入力OK',
  dropped: 'コンボ落ち',
  droppedInputOk: '入力OK・コンボ落ち',
  blocked: 'ガードされた',
  reset: 'リセット',
  current: '次',
  pending: '未到達',
  chip: '{move}: {state}。ヒット {connected}/{expected}、ダメージ {damage}。',
};

const ko: HitVerifyDictionary = {
  title: '더미 타격',
  hud: 'HUD ✓',
  hudHint: 'Attack Info와 동기화됨. 초록색은 실제로 맞았다는 뜻입니다.',
  inputs: '입력만 확인',
  inputsHint: 'HUD가 꺼져 있습니다. 버튼은 확인하지만 타격은 확인할 수 없습니다. 프랙티스에서 Attack Info를 켜세요.',
  connected: '히트',
  partial: '일부 히트',
  input_only: '입력 OK · 히트 없음',
  noHitDue: '입력 OK',
  dropped: '콤보 실수',
  droppedInputOk: '입력 OK · 콤보 실수',
  blocked: '가드됨',
  reset: '리셋',
  current: '다음',
  pending: '대기',
  chip: '{move}: {state}. 히트 {connected}/{expected}, 대미지 {damage}.',
};

const ur: HitVerifyDictionary = {
  title: 'ڈمی پر ہٹس',
  hud: 'HUD ✓',
  hudHint: 'Attack Info منسلک ہے۔ سبز کا مطلب ہے کہ ہٹ واقعی لگی۔',
  inputs: 'صرف اِن پٹس',
  inputsHint: 'HUD بند ہے۔ آپ کے بٹن چیک ہوتے ہیں، مگر کسی ہٹ کی تصدیق نہیں ہو سکتی۔ پریکٹس موڈ میں Attack Info آن کریں۔',
  connected: 'لگ گئی',
  partial: 'ادھوری',
  input_only: 'اِن پٹ درست · ہٹ نہیں لگی',
  noHitDue: 'اِن پٹ درست',
  dropped: 'ڈراپ',
  droppedInputOk: 'اِن پٹ درست · ڈراپ',
  blocked: 'بلاک ہو گئی',
  reset: 'ری سیٹ',
  current: 'اگلا',
  pending: 'باقی',
  chip: '{move}: {state}۔ ہٹس {connected}/{expected}، ڈیمج {damage}۔',
};

const ru: HitVerifyDictionary = {
  title: 'Попадания по манекену',
  hud: 'HUD ✓',
  hudHint: 'Attack Info синхронизирован. Зелёный цвет означает, что удар действительно попал.',
  inputs: 'Только ввод',
  inputsHint: 'HUD выключен. Кнопки проверяются, но попадания подтвердить нельзя. Включите Attack Info в тренировке.',
  connected: 'Попал',
  partial: 'Частично',
  input_only: 'Ввод OK · Нет попадания',
  noHitDue: 'Ввод OK',
  dropped: 'Дроп',
  droppedInputOk: 'Ввод OK · Дроп',
  blocked: 'Заблокирован',
  reset: 'Сброс',
  current: 'Далее',
  pending: 'Впереди',
  chip: '{move}: {state}. Попадания {connected}/{expected}, урон {damage}.',
};

const pt: HitVerifyDictionary = {
  title: 'Acertos no boneco',
  hud: 'HUD ✓',
  hudHint: 'O Attack Info está sincronizado. Verde significa que o golpe conectou de verdade.',
  inputs: 'Só inputs',
  inputsHint: 'O HUD está desligado. Seus botões são conferidos, mas nenhum golpe pode ser confirmado. Mostre o Attack Info no modo treino.',
  connected: 'Conectou',
  partial: 'Parcial',
  input_only: 'Input OK · Sem acerto',
  noHitDue: 'Input OK',
  dropped: 'Drop',
  droppedInputOk: 'Input OK · Drop',
  blocked: 'Bloqueado',
  reset: 'Reset',
  current: 'Próximo',
  pending: 'Pendente',
  chip: '{move}: {state}. Acertos {connected}/{expected}, dano {damage}.',
};

export const HIT_VERIFY_DICTIONARIES: Record<LanguageId, HitVerifyDictionary> = { en, es, ja, ko, ur, ru, pt };

export function hitVerifyText(locale: LanguageId, key: HitVerifyKey, vars?: Record<string, string | number>): string {
  const text = interpolate(HIT_VERIFY_DICTIONARIES[locale][key], vars);
  return LOCALE_META[locale].dir === 'rtl' ? isolateLtr(text) : text;
}
