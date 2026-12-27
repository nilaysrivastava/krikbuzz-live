import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { messageOf } from '@/lib/api';
import { DEMO_LOGIN } from '@/lib/demo-login';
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

  async function go(how: typeof mode, form: Record<string, string>): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    try {
      await enter(how, form);
      return true;
    } catch (error) {
      setProblem(messageOf(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void go(mode, Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>);
  }
  async function enterDemo(): Promise<void> {
    if (!(await go('login', DEMO_LOGIN))) return;
    toast.success('You are in, with every feature open', {
      description: 'Your menu at the top right can make the next ball a six, a four or a wicket.',
      duration: 9_000,
    });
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
      <section aria-label="Demo account" className="mb-5 grid gap-3 rounded-2xl bg-deep p-4">
        <p className="leading-snug">
          <b>Judging this app?</b>{' '}
          <span className="text-mute">
            This login opens every feature, for fans and for admins.
          </span>
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
          <dt className="text-mute">Email</dt>
          <dd className="font-semibold select-all">{DEMO_LOGIN.email}</dd>
          <dt className="text-mute">Password</dt>
          <dd className="font-semibold select-all">{DEMO_LOGIN.password}</dd>
        </dl>
        <Button disabled={busy} onClick={() => void enterDemo()}>
          Enter with the demo account
        </Button>
      </section>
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
