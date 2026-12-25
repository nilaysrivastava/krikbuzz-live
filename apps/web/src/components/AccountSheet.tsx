import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { Sheet } from '@/ui/sheet';

type Step = 'home' | 'password' | 'delete';

export function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, leave } = useSession();
  const [step, setStep] = useState<Step>('home');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function go(to: Step): void {
    setStep(to);
    setProblem(null);
  }
  function close(): void {
    go('home');
    onClose();
  }
  /** Runs one change, and says how it went. */
  async function run(change: () => Promise<unknown>, done: string, signedOut = false) {
    setBusy(true);
    setProblem(null);
    try {
      await change();
      if (signedOut) leave();
      toast.success(done);
      close();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  const read = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
  };

  return (
    <Sheet
      open={open && user !== null}
      onClose={close}
      title={{ home: 'Your account', password: 'Change password', delete: 'Delete account' }[step]}
      description={
        step === 'delete'
          ? 'This also deletes your predictions, points and messages. It cannot be undone.'
          : step === 'password'
            ? 'You stay signed in here. Every other device is signed out.'
            : `${user?.name}, ${user?.email}`
      }
    >
      {step === 'home' && (
        <div className="grid gap-2.5">
          <Button look="outline" className="h-12" onClick={() => go('password')}>
            Change password
          </Button>
          <Button
            look="outline"
            className="h-12"
            disabled={busy}
            onClick={() =>
              void run(
                () => api('POST', '/auth/logout-everywhere'),
                'You are signed out on every device.',
                true,
              )
            }
          >
            Sign out everywhere
          </Button>
          <Button
            look="quiet"
            className="h-12 text-out hover:text-out"
            onClick={() => go('delete')}
          >
            Delete account
          </Button>
        </div>
      )}
      {step === 'password' && (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            const { current, next } = read(event);
            void run(
              () => api('POST', '/auth/password', { current, next }),
              'Your password is changed.',
            );
          }}
        >
          <Field
            label="Current password"
            name="current"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
          />
          <Field
            label="New password"
            name="next"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={128}
            hint="At least 8 characters"
          />
          <Problem>{problem}</Problem>
          <Actions busy={busy} onBack={() => go('home')} label="Change password" />
        </form>
      )}
      {step === 'delete' && (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            const { password } = read(event);
            void run(
              () => api('DELETE', '/auth/me', { password }),
              'Your account is deleted.',
              true,
            );
          }}
        >
          <Field
            label="Your password, to be sure"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
          />
          <Problem>{problem}</Problem>
          <Actions busy={busy} onBack={() => go('home')} label="Delete for good" danger />
        </form>
      )}
      {step === 'home' && problem && (
        <div className="mt-4">
          <Problem>{problem}</Problem>
        </div>
      )}
    </Sheet>
  );
}

const Problem = ({ children }: { children: string | null }) =>
  children && (
    <p role="alert" className="font-semibold text-out">
      {children}
    </p>
  );

function Actions({
  busy,
  label,
  danger = false,
  onBack,
}: {
  busy: boolean;
  label: string;
  danger?: boolean;
  onBack: () => void;
}) {
  return (
    <div className="grid grid-cols-[auto_1fr] gap-2.5">
      <Button look="outline" className="h-12" onClick={onBack}>
        Back
      </Button>
      <Button
        type="submit"
        look={danger ? 'solid' : 'team'}
        disabled={busy}
        className={danger ? 'h-12 bg-out hover:bg-out hover:brightness-110' : 'h-12'}
      >
        {busy ? 'One moment…' : label}
      </Button>
    </div>
  );
}
