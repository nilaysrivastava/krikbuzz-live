import { type Language, useListen } from '@/lib/listen';
import { chooseLanguage } from '@/lib/radio';
import { cn } from '@/lib/utils';

const LANGUAGES: [Language, string][] = [
  ['en', 'English'],
  ['hi', 'हिन्दी'],
];

/** The language of the commentary, on the page and on the radio. */
export function LanguageSwitch({ className }: { className?: string }) {
  const language = useListen((listen) => listen.language);
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons that act at once, not a form fieldset
    <div
      role="group"
      aria-label="Commentary language"
      className={cn('flex rounded-xl bg-deep p-0.5', className)}
    >
      {LANGUAGES.map(([id, label]) => (
        <button
          key={id}
          type="button"
          lang={id}
          aria-pressed={language === id}
          onClick={() => void chooseLanguage(id)}
          className={cn(
            'min-h-11 rounded-[10px] px-4 font-semibold transition-colors',
            language === id ? 'bg-lamp text-on-light' : 'text-mute hover:text-ink',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
