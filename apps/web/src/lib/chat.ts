import { create } from 'zustand';
import type { ChatMessage } from '../../../server/src/chat/store.ts';
import { api, messageOf } from './api.ts';
import { onLive, onReturn } from './live.ts';
import { useSession } from './session.ts';
import { MATCH_PATH } from './which.ts';

const KEEP = 200;

/** Our own message on its way. Only we can see it, until the server has checked it. */
export interface Outgoing {
  key: number;
  text: string;
}

interface ChatStore {
  messages: ChatMessage[] | null;
  outgoing: Outgoing[];
  error: string | null;
  load: () => Promise<void>;
  /** Throws if the message was refused. Either way it is no longer on its way. */
  send: (text: string) => Promise<void>;
  /** Tells us about a message that should not be there. Enough reports take it down. */
  report: (id: string) => Promise<void>;
  /** Our own message, or anyone's for an admin. */
  remove: (id: string) => Promise<void>;
}

let nextKey = 0;

/** Our own message arrives twice: once as the reply, once live. Keep it once, in order. */
function merge(have: ChatMessage[], more: ChatMessage[]): ChatMessage[] {
  const byId = new Map([...have, ...more].map((message) => [message.id, message]));
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(-KEEP);
}

export const useChat = create<ChatStore>()((set, get) => ({
  messages: null,
  outgoing: [],
  error: null,
  load: async () => {
    set({ error: null });
    try {
      const { messages } = await api<{ messages: ChatMessage[] }>('GET', `${MATCH_PATH}/chat`);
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
    const key = nextKey++;
    set({ outgoing: [...get().outgoing, { key, text }] });
    const without = () => get().outgoing.filter((one) => one.key !== key);
    try {
      const { message } = await api<{ message: ChatMessage }>('POST', `${MATCH_PATH}/chat`, {
        text,
      });
      // Both at once, so that it never shows twice or blinks.
      set({ messages: merge(get().messages ?? [], [message]), outgoing: without() });
    } catch (failure) {
      set({ outgoing: without() });
      throw failure;
    }
  },
  report: async (id) => {
    await api('POST', `${MATCH_PATH}/chat/${id}/report`);
    // Whatever the others decide, this fan does not want to see it.
    drop(id);
  },
  remove: async (id) => {
    await api('DELETE', `${MATCH_PATH}/chat/${id}`);
    drop(id);
  },
}));

onLive('chat', (message: ChatMessage) => {
  useChat.setState(({ messages, outgoing }) => {
    // Our own can arrive here before the server's reply does. It is no longer on its way.
    const mine = message.user.id === useSession.getState().user?.id;
    const at = mine ? outgoing.findIndex(({ text }) => text === message.text) : -1;
    return {
      messages: merge(messages ?? [], [message]),
      outgoing: outgoing.filter((_, index) => index !== at),
    };
  });
});
// Moderation can take a message down a few seconds after it appeared.
onLive('chat-removed', ({ messageId }) => drop(messageId));
function drop(messageId: string): void {
  useChat.setState(({ messages }) => ({
    messages: messages?.filter(({ id }) => id !== messageId) ?? null,
  }));
}
// What was said while we were away.
onReturn(() => void useChat.getState().load());
