import { currentInnings, formatOvers, teamById } from '@krikbuzz/engine';
import { toast } from 'sonner';
import { create } from 'zustand';
import { type Language, useListen } from './listen.ts';
import { useLive } from './live.ts';
import type { Ball, MatchView } from './match.ts';
import { useReel } from './reel.ts';
import { duckCrowd } from './sound.ts';
import { forSpeaking } from './voice.ts';
import { whatToSay } from './what-to-say.ts';

type Hindi = typeof import('./hindi.ts');

/** The Hindi lines, once they have been fetched. Most fans never need them. */
export const useHindi = create<{ hindi: Hindi | null }>()(() => ({ hindi: null }));
export async function loadHindi(): Promise<void> {
  if (useHindi.getState().hindi) return;
  try {
    useHindi.setState({ hindi: await import('./hindi.ts') });
  } catch {
    // Offline, or the site was updated since this page was opened. English still works.
    toast.error('Could not fetch the Hindi commentary. Reload the page and try again.');
  }
}

/** The score in words. At the end of an over it says so. In the middle of one, it gives the overs. */
function scoreLine({ state }: MatchView, ball: Ball, language: Language, overEnded: boolean) {
  const innings = state.innings[ball.innings - 1] ?? currentInnings(state);
  const { runs, wickets, battingTeamId: teamId, legalBalls } = innings;
  const over = overEnded ? String(ball.over + 1) : formatOvers(legalBalls);
  const balls = state.oversPerInnings * 6 - legalBalls;
  const needed = innings.target === null ? null : { runs: innings.target - runs, balls };
  const { hindi } = useHindi.getState();
  if (language === 'hi' && hindi) {
    return hindi.hindiScore({ teamId, over, overEnded, runs, wickets, needed });
  }
  const { name } = teamById(teamId);
  const chase =
    needed && needed.runs > 0 && balls > 0 ? ` They need ${needed.runs} from ${balls} balls.` : '';
  return overEnded
    ? `End of over ${over}. ${name}, ${runs} for ${wickets}.${chase}`
    : `${name} are ${runs} for ${wickets} after ${over} overs.${chase}`;
}

/** The best voice this device has for a language. Null if it has none, or has not said yet. */
function voiceFor(language: Language): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const wanted = language === 'hi' ? ['hi-IN', 'hi'] : ['en-IN', 'en-GB', 'en'];
  for (const code of wanted) {
    const found = voices.find(({ lang }) => lang.replace('_', '-').startsWith(code));
    if (found) return found;
  }
  return null;
}

export const canSpeak = () => 'speechSynthesis' in window;

function say(text: string, language: Language): void {
  if (!text || !canSpeak()) return;
  const speech = new SpeechSynthesisUtterance(language === 'hi' ? text : forSpeaking(text));
  speech.lang = language === 'hi' ? 'hi-IN' : 'en-IN';
  speech.voice = voiceFor(language);
  speech.rate = 1.12;
  speech.onstart = () => duckCrowd(true);
  speech.onend = () => !window.speechSynthesis.pending && duckCrowd(false);
  speech.onerror = () => duckCrowd(false);
  window.speechSynthesis.speak(speech);
}

function hushRadio(): void {
  window.speechSynthesis?.cancel();
  duckCrowd(false);
}

export async function startRadio(): Promise<void> {
  const { language, set } = useListen.getState();
  if (!canSpeak()) {
    toast.error('This browser cannot read aloud. Try another one.');
    return;
  }
  // Safari only speaks later if something was said during the tap.
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  if (language === 'hi') {
    await loadHindi();
    const known = window.speechSynthesis.getVoices().length > 0;
    if (known && !voiceFor('hi')) {
      toast.error('This device has no Hindi voice. You can still read the commentary in Hindi.');
      return;
    }
  }
  set({ radio: true });
  const { view } = useLive.getState();
  const ball = view?.balls.at(-1);
  if (view && ball) say(scoreLine(view, ball, language, false), language);
}
export function stopRadio(): void {
  useListen.getState().set({ radio: false });
  hushRadio();
}

/** Changes the commentary everywhere. The radio says something in the new language straight away. */
export async function chooseLanguage(language: Language): Promise<void> {
  const { radio, language: before, set } = useListen.getState();
  if (language === before) return;
  set({ language });
  if (!radio) return;
  // Starting again checks whether this device has a voice for it.
  stopRadio();
  await startRadio();
}

useLive.subscribe((now, before) => {
  const { radio, language } = useListen.getState();
  if (!radio || !now.view || now.view === before.view || useReel.getState().balls) return;
  // Only the ball that has just been bowled, never a replay after a lost connection.
  if (now.view.lastSeq !== (before.view?.lastSeq ?? 0) + 1) return;
  const ball = now.view.balls.at(-1);
  if (!ball) return;
  const { line, interrupt, score } = whatToSay(ball, window.speechSynthesis.speaking);
  const { hindi } = useHindi.getState();
  if (interrupt) hushRadio();
  if (line) {
    say(language === 'hi' && hindi ? hindi.hindiLine(ball) : (ball.commentary ?? ''), language);
  }
  if (score) say(scoreLine(now.view, ball, language, true), language);
});
// A replay tells its own story.
useReel.subscribe((now, before) => {
  if (now.balls && !before.balls && useListen.getState().radio) hushRadio();
});
if (useListen.getState().language === 'hi') void loadHindi();
useListen.subscribe((now, before) => {
  if (now.language === before.language) return;
  if (now.language === 'hi') void loadHindi();
  if (now.radio) hushRadio();
});
