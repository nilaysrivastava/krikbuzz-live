import { useEffect, useRef, useState } from 'react';

/** The parts of the browser's speech recognition that we use. Chrome and Safari have it. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionMaker = new () => Recognition;

/** Indian English, so that names and accents are heard better. */
const LANGUAGE = 'en-IN';

const maker = (): RecognitionMaker | undefined => {
  const browser = window as unknown as Record<string, RecognitionMaker | undefined>;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
};
export const canListen = () => maker() !== undefined;

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'Allow the microphone for this page, then try again.',
  'service-not-allowed': 'This browser does not allow voice here. Type your question instead.',
  'audio-capture': 'No microphone found. Type your question instead.',
  'no-speech': 'I did not hear anything. Tap the microphone and try again.',
  network: 'Voice needs a connection. Check yours, or type your question.',
};

/** Listens for one spoken question. The browser turns speech into text; we only get the words. */
export function useVoice(onHeard: (question: string) => void) {
  const [listening, setListening] = useState(false);
  const [words, setWords] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const active = useRef<Recognition | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function start(): void {
    const Maker = maker();
    if (!Maker || active.current) return;
    hush();
    unlockSpeech();
    const recognition = new Maker();
    let heard = '';
    recognition.lang = LANGUAGE;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      heard = Array.from(results, (result) => result[0]?.transcript ?? '').join(' ');
      setWords(heard);
    };
    recognition.onerror = ({ error }) => {
      heard = ''; // Half a question could mean something else.
      // "aborted" is what happens when we stop it ourselves.
      if (error !== 'aborted') setProblem(PROBLEMS[error] ?? 'Voice did not work. Try again.');
    };
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      setWords('');
      if (heard.trim()) onHeard(heard.trim());
    };
    active.current = recognition;
    setProblem(null);
    setListening(true);
    try {
      recognition.start();
    } catch {
      active.current = null;
      setListening(false);
      setProblem('Voice did not work. Try again.');
    }
  }
  /** Finishes early and uses what was heard so far. */
  const stop = () => active.current?.stop();
  return { listening, words, problem, start, stop };
}

/** Safari only speaks if speaking began with a tap, so begin with silence while we have one. */
function unlockSpeech(): void {
  window.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
}

export const hush = () => window.speechSynthesis?.cancel();

export function speak(answer: string): void {
  if (!window.speechSynthesis) return;
  hush();
  const speech = new SpeechSynthesisUtterance(forSpeaking(answer));
  speech.lang = LANGUAGE;
  window.speechSynthesis.speak(speech);
}

/** "168/7 (1 . 4 W)" is fine to read but not to hear. */
export function forSpeaking(answer: string): string {
  return answer
    .replace(/ ?\((?:(?:\.|\d|W|wd|nb|\d?l?b)(?:\+\d)? ?)+\)/g, '')
    .replace(/(\d+)\/(\d+)/g, '$1 for $2')
    .replace(/\bkm\/h\b/g, 'kilometres an hour')
    .replace(/\blbw\b/g, 'L B W')
    .replace(/\bc & b\b/g, 'caught and bowled by')
    .replace(/\bst (?=[A-Z])/g, 'stumped ')
    .replace(/\bc (?=[A-Z])/g, 'caught ')
    .replace(/\bb (?=[A-Z])/g, 'bowled ');
}
