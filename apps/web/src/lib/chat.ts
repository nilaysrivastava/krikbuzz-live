import { create } from 'zustand';
import type { ChatMessage } from '../../../server/src/chat/store.ts';
import { api, messageOf } from './api.ts';
import { onLive, onReturn } from './live.ts';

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
      // Anything the server left out of this stretch was removed while we were away.
      const oldest = messages[0]?.id ?? '';
      const newest = messages.at(-1)?.id ?? '';
      const outside = (get().messages ?? []).filter(({ id }) => id < oldest || id > newest);
      set({ messages: merge(outside, messages) });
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
// Moderation can take a message down a few seconds after it appeared.
onLive('chat-removed', ({ messageId }) => {
  useChat.setState(({ messages }) => ({
    messages: messages?.filter(({ id }) => id !== messageId) ?? null,
  }));
});
// What was said while we were away.
onReturn(() => void useChat.getState().load());
