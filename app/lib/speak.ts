// Read answers aloud in the most natural voice this phone or browser has.
import { setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

const chosen: Record<string, string | null> = {}; // per language; missing = not looked yet

/** Neural / enhanced voices sound like a person; pick one, Indian English first. */
function score(v: Speech.Voice, hindi: boolean): number {
  const name = `${v.name} ${v.identifier}`.toLowerCase();
  const lang = v.language.toLowerCase().replace('_', '-');
  if (hindi ? !lang.startsWith('hi') : !lang.startsWith('en')) return -1;
  let s = 0;
  if (lang === 'en-in' || lang === 'hi-in') s += 40;
  else if (lang === 'en-gb' || lang === 'en-us') s += 10;
  if (v.quality === Speech.VoiceQuality.Enhanced) s += 30;
  if (/natural|neural|premium|enhanced|wavenet|studio/.test(name)) s += 35;
  if (/google/.test(name)) s += 20; // Chrome's online voices are far smoother than the system ones
  if (/network/.test(name)) s += 15; // Android's online voices
  if (/compact|espeak|robot|novelty|whisper|bells|zarvox|bad news/.test(name)) s -= 60;
  if (/-local/.test(name)) s -= 5;
  return s;
}

async function bestVoice(hindi: boolean): Promise<string | null> {
  const key = hindi ? 'hi' : 'en';
  if (key in chosen) return chosen[key];
  try {
    let voices = await Speech.getAvailableVoicesAsync();
    // Browsers load their voice list a moment after the page.
    if (!voices.length && Platform.OS === 'web') {
      await new Promise((r) => setTimeout(r, 400));
      voices = await Speech.getAvailableVoicesAsync();
    }
    const best = voices.map((v) => ({ v, s: score(v, hindi) })).sort((a, b) => b.s - a.s)[0];
    chosen[key] = best && best.s >= 0 ? best.v.identifier : null;
  } catch {
    chosen[key] = null;
  }
  return chosen[key];
}

/** Make the written answer sound right when spoken: dates, symbols, masked numbers. */
function forSpeech(text: string): string {
  return text
    .replace(/[*_`#>]/g, '')
    .replace(/₹\s?([\d,]+)/g, '$1 rupees')
    .replace(/X{3,}(\d+)/gi, 'ending in $1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `lang` 'hi' reads with a Hindi voice; English and Hinglish with an Indian English one. */
export async function speak(text: string, onDone?: () => void, lang: 'en' | 'hi' | 'hinglish' = 'en') {
  const hindi = lang === 'hi';
  Speech.stop();
  if (Platform.OS !== 'web') {
    // After recording, iOS plays through the earpiece unless we switch back.
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
  }
  const voice = await bestVoice(hindi);
  Speech.speak(forSpeech(text), {
    voice: voice ?? undefined,
    language: voice ? undefined : hindi ? 'hi-IN' : 'en-IN',
    rate: 0.98,
    pitch: 1,
    onDone,
    onStopped: onDone,
    onError: () => onDone?.(),
  });
}

export function stopSpeaking() {
  Speech.stop();
}
