import { create } from 'zustand';
import type { ChatMessage } from '../../../server/src/chat/store.ts';
import { api, messageOf } from './api.ts';
import { onLive, useLive } from './live.ts';

const KEEP = 200;

interface ChatStore {
  messages: ChatMessage[] | null;
  error: string | null;
  load: () => Promise<void>;
  send: (text: string) => Promise<void>;
}

/** Our own message arrives twice: once as the reply, once live. Keep it once, in order. */
function merge(have: ChatMessage[], more: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...have, ...more].map((message) => [message.id, message]));
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(-KEEP);
}

export const useChat = create<ChatStore>()((set, get) => ({
  messages: null,
  error: null,
  load: async () => {
    set({ error: null });
    try {
      const { messages } = await api<{ messages: ChatMessage[] }>('GET', '/matches/demo/chat');
      set({ messages: merge(get().messages ?? [], messages) });
    } catch (error) {
      if (!get().messages) set({ error: messageOf(error) });
    }
  },
  send: async (text) => {
    const { message } = await api<{ message: ChatMessage }>('POST', '/matches/demo/chat', { text });
    set({ messages: merge(get().messages ?? [], [message]) });
  },
}));

onLive('chat', (message) => {
  useChat.setState(({ messages }) => ({ messages: merge(messages ?? [], [message]) }));
});
// Chat is not replayed like balls are, so fetch what was said while we were away.
useLive.subscribe((now, before) => {
  if (now.status === 'live' && before.status === 'reconnecting') void useChat.getState().load();
});
