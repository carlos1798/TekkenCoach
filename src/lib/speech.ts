export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

/** Best installed voice for a BCP-47 tag: exact region first, then any voice of the language. */
export function findVoice(tag: string, voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const normalize = (lang: string) => lang.replace('_', '-').toLowerCase();
  const wanted = normalize(tag);
  const language = wanted.split('-')[0];
  return voices.find(voice => normalize(voice.lang) === wanted)
    ?? voices.find(voice => normalize(voice.lang).split('-')[0] === language)
    ?? null;
}

export function speak(text: string, tag: string) {
  if (!canSpeak()) return;
  try {
    window.speechSynthesis.cancel();
    // Isolation marks are for the screen only.
    const utterance = new SpeechSynthesisUtterance(text.replace(/[\u2066-\u2069]/g, ''));
    utterance.lang = tag;
    utterance.voice = findVoice(tag, window.speechSynthesis.getVoices());
    utterance.rate = 1.08;
    window.speechSynthesis.speak(utterance);
  } catch { /* A broken speech engine must never stop the training. */ }
}
