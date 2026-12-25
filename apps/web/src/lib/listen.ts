import { create } from 'zustand';

export type Language = 'en' | 'hi';

interface ListenStore {
  /** Crowd sound, made in the browser. */
  crowd: boolean;
  /** Reads the commentary aloud. */
  radio: boolean;
  /** Of the commentary, on the page and on the radio. */
  language: Language;
  set: (change: Partial<Pick<ListenStore, 'crowd' | 'radio' | 'language'>>) => void;
}

const KEY = 'krikbuzz.listen';

function readLanguage(): Language {
  try {
    return localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
}

/**
 * What the fan wants to hear. Sound always starts off, because a page that makes noise by itself is
 * rude, and browsers do not allow it. Only the language is remembered.
 */
export const useListen = create<ListenStore>()((set) => ({
  crowd: false,
  radio: false,
  language: readLanguage(),
  set: (change) => {
    set(change);
    if (!change.language) return;
    document.documentElement.dataset.language = change.language;
    try {
      localStorage.setItem(KEY, change.language);
    } catch {}
  },
}));
