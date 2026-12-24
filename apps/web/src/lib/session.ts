import { create } from 'zustand';
import type { User } from '../../../server/src/auth/sessions.ts';
import { ApiError, api, hasToken, setToken, whenSessionExpires } from './api.ts';
import { onReturn } from './live.ts';

interface SessionStore {
  user: User | null;
  /** Why the login box is open, such as "to predict". Null when it is closed. */
  asking: string | null;
  /** Runs `action` now, or after the fan logs in. */
  withLogin: (reason: string, action: () => void) => void;
  open: () => void;
  close: () => void;
  enter: (mode: 'login' | 'signup', form: Record<string, string>) => Promise<void>;
  leave: () => void;
  restore: () => Promise<void>;
}

let afterLogin: (() => void) | null = null;

export const useSession = create<SessionStore>()((set, get) => ({
  user: null,
  asking: null,
  withLogin: (reason, action) => {
    if (get().user) return action();
    afterLogin = action;
    set({ asking: reason });
  },
  open: () => {
    afterLogin = null;
    set({ asking: 'to predict overs and join the chat' });
  },
  close: () => {
    afterLogin = null;
    set({ asking: null });
  },
  enter: async (mode, form) => {
    const { token, user } = await api<{ token: string; user: User }>('POST', `/auth/${mode}`, form);
    setToken(token);
    set({ user, asking: null });
    afterLogin?.();
    afterLogin = null;
  },
  leave: () => {
    void api('POST', '/auth/logout').catch(() => {});
    setToken(null);
    set({ user: null });
  },
  restore: async () => {
    if (!hasToken()) return;
    try {
      set({ user: (await api<{ user: User }>('GET', '/auth/me')).user });
    } catch (error) {
      // Being offline is not a reason to log someone out.
      if (error instanceof ApiError && error.status === 401) setToken(null);
    }
  },
}));

// If the page was opened offline, we could not check who is signed in until now.
onReturn(() => {
  if (!useSession.getState().user) void useSession.getState().restore();
});
whenSessionExpires(() => {
  setToken(null);
  useSession.setState({ user: null });
});
