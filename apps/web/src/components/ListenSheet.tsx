import { Switch } from 'radix-ui';
import { useId } from 'react';
import { type Language, useListen } from '@/lib/listen';
import { canSpeak, startRadio, stopRadio } from '@/lib/radio';
import { cn } from '@/lib/utils';
import { Sheet } from '@/ui/sheet';

const LANGUAGES: [Language, string][] = [
  ['en', 'English'],
  ['hi', 'हिन्दी'],
];

export function ListenSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { crowd, radio, language, set } = useListen();
  async function choose(next: Language): Promise<void> {
    set({ language: next });
    // Say something in the new language straight away, or stop if this device cannot.
    if (radio) {
      stopRadio();
      await startRadio();
    }
  }
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Listen"
      description="Put the phone down and follow the match by ear."
    >
      <div className="grid gap-1">
        <Setting
          label="Crowd sound"
          hint="Bat on ball, cheers and groans"
          on={crowd}
          onChange={(on) => set({ crowd: on })}
        />
        {canSpeak() && (
          <Setting
            label="Radio commentary"
            hint="Reads the big moments, and the score after each over"
            on={radio}
            onChange={(on) => (on ? void startRadio() : stopRadio())}
          />
        )}
        <div className="flex items-center justify-between gap-4 py-3">
          <p id="language-label" className="font-semibold">
            Commentary in
          </p>
          {/* biome-ignore lint/a11y/useSemanticElements: buttons that act at once, not a form fieldset */}
          <div
            role="group"
            aria-labelledby="language-label"
            className="flex rounded-xl bg-deep p-1"
          >
            {LANGUAGES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                lang={id}
                aria-pressed={language === id}
                onClick={() => void choose(id)}
                className={cn(
                  'min-h-10 rounded-lg px-4 font-semibold transition-colors',
                  language === id ? 'bg-lamp text-on-light' : 'text-mute',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function Setting({
  label,
  hint,
  on,
  onChange,
}: {
  label: string;
  hint: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line py-3">
      <label htmlFor={id} className="flex-1 cursor-pointer">
        <span className="block font-semibold">{label}</span>
        <span className="block text-sm text-mute">{hint}</span>
      </label>
      <Switch.Root
        id={id}
        checked={on}
        onCheckedChange={onChange}
        className="h-8 w-14 rounded-full bg-line p-1 transition-colors data-[state=checked]:bg-team"
      >
        <Switch.Thumb className="block size-6 rounded-full bg-ink transition-transform data-[state=checked]:translate-x-6" />
      </Switch.Root>
    </div>
  );
}
