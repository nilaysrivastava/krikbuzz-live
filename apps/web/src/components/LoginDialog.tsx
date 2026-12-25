import { type FormEvent, useState } from 'react';
import { messageOf } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { Sheet } from '@/ui/sheet';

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
    <Sheet
      open={asking !== null}
      onClose={close}
      title={joining ? 'Join the stands' : 'Welcome back'}
      description={`${joining ? 'Make an account' : 'Log in'} ${asking ?? ''}.`}
    >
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
    </Sheet>
  );
}
