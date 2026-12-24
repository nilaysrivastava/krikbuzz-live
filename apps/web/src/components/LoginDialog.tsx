import { X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type FormEvent, useState } from 'react';
import { messageOf } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';

/** A sheet from the bottom on a phone, a box in the middle on a larger screen. */
export function LoginDialog() {
  const { asking, close, enter } = useSession();
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const joining = mode === 'signup';

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setProblem(null);
    try {
      await enter(mode, form);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  function swap(): void {
    setMode(joining ? 'login' : 'signup');
    setProblem(null);
  }

  return (
    <Dialog.Root open={asking !== null} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-deep/80" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[92svh] overflow-y-auto rounded-t-3xl bg-night p-5 pb-[max(20px,env(safe-area-inset-bottom))] shadow-2xl sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[420px] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:p-7">
          <Dialog.Title className="pr-12 text-2xl font-extrabold">
            {joining ? 'Join the stands' : 'Welcome back'}
          </Dialog.Title>
          <Dialog.Description className="mt-1 mb-5 text-mute">
            {`${joining ? 'Make an account' : 'Log in'} ${asking ?? ''}.`}
          </Dialog.Description>
          <form key={mode} onSubmit={submit} className="grid gap-4">
            {joining && (
              <Field
                label="Name"
                name="name"
                autoComplete="nickname"
                required
                maxLength={40}
                hint="Shown in chat and on the leaderboard"
              />
            )}
            <Field
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
            />
            <Field
              label="Password"
              name="password"
              type="password"
              autoComplete={joining ? 'new-password' : 'current-password'}
              required
              minLength={joining ? 8 : 1}
              maxLength={128}
              {...(joining && { hint: 'At least 8 characters' })}
            />
            {problem && (
              <p role="alert" className="font-semibold text-out">
                {problem}
              </p>
            )}
            <Button type="submit" look="team" disabled={busy} className="h-12 text-lg">
              {busy ? 'One moment…' : joining ? 'Create account' : 'Log in'}
            </Button>
          </form>
          <Button look="quiet" className="mt-2 w-full" onClick={swap}>
            {joining ? 'I already have an account' : 'I need an account'}
          </Button>
          {/* Last in the page order, so that focus starts in the first field. */}
          <Dialog.Close asChild>
            <Button look="quiet" aria-label="Close" className="absolute top-3.5 right-3 px-3">
              <X aria-hidden="true" className="size-5" />
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
