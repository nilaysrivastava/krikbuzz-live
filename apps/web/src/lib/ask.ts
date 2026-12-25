import { create } from 'zustand';
import { api, messageOf } from './api.ts';
import { MATCH_PATH } from './which.ts';

export interface Exchange {
  id: number;
  question: string;
  /** Asked by voice, so the answer is read out too. */
  aloud: boolean;
  /** Null while we wait. */
  reply: Reply | null;
  error: string | null;
}
interface Reply {
  answer: string;
  /** False for a refusal: the scorecard cannot tell us. */
  answered: boolean;
  tryThese?: string[];
  asOf?: { innings: number; overs: string };
}

interface AskStore {
  exchanges: Exchange[];
  ask: (question: string, aloud?: boolean) => Promise<Reply | null>;
  /** Asks a failed question again, in the same place. */
  retry: (id: number) => Promise<void>;
}

const KEEP = 20;
let nextId = 1;

export const useAsk = create<AskStore>()((set, get) => {
  const change = (id: number, change: Partial<Exchange>) =>
    set({ exchanges: get().exchanges.map((one) => (one.id === id ? { ...one, ...change } : one)) });

  async function send(id: number, question: string): Promise<Reply | null> {
    change(id, { reply: null, error: null });
    try {
      const reply = await api<Reply>('POST', `${MATCH_PATH}/ask`, { question });
      change(id, { reply });
      return reply;
    } catch (error) {
      change(id, { error: messageOf(error) });
      return null;
    }
  }

  return {
    exchanges: [],
    ask: (question, aloud = false) => {
      const id = nextId++;
      const fresh: Exchange = { id, question, aloud, reply: null, error: null };
      set({ exchanges: [...get().exchanges, fresh].slice(-KEEP) });
      return send(id, question);
    },
    retry: async (id) => {
      const failed = get().exchanges.find((one) => one.id === id);
      if (failed) await send(id, failed.question);
    },
  };
});
