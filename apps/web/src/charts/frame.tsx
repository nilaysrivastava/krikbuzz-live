import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useState,
} from 'react';

/** The size a chart has to fill, kept up to date. Charts are drawn in real pixels, so text stays sharp. */
export function useWidth(): [number, (box: HTMLElement | null) => (() => void) | undefined] {
  const [width, setWidth] = useState(0);
  const measure = useCallback((box: HTMLElement | null) => {
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return [width, measure];
}

/**
 * A chart to read by sliding a finger or the mouse along it, or with the arrow keys. `steps` is how
 * many positions there are, and `xOf` where each one is.
 */
export function Scrub({
  label,
  steps,
  height,
  xOf,
  describe,
  tip,
  children,
}: {
  label: string;
  steps: number;
  height: number;
  xOf: (step: number, width: number) => number;
  /** The step in words, for screen readers. */
  describe: (step: number) => string;
  tip: (step: number) => ReactNode;
  children: (width: number, step: number | null) => ReactNode;
}) {
  const [width, measure] = useWidth();
  const [step, setStep] = useState<number | null>(null);
  const shown = step === null ? null : Math.min(step, steps - 1);

  function follow(event: PointerEvent<HTMLDivElement>): void {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let nearest = 0;
    for (let i = 1; i < steps; i++) {
      if (Math.abs(xOf(i, width) - x) < Math.abs(xOf(nearest, width) - x)) nearest = i;
    }
    setStep(nearest);
  }
  function press(event: KeyboardEvent): void {
    const from = shown ?? steps - 1;
    const to = {
      ArrowLeft: from - 1,
      ArrowRight: shown === null ? from : from + 1,
      Home: 0,
      End: steps - 1,
    }[event.key];
    if (event.key === 'Escape') setStep(null);
    if (to === undefined) return;
    event.preventDefault();
    setStep(Math.max(0, Math.min(steps - 1, to)));
  }

  const x = shown === null ? 0 : xOf(shown, width);
  return (
    <div
      ref={measure}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={1}
      aria-valuemax={Math.max(1, steps)}
      aria-valuenow={(shown ?? steps - 1) + 1}
      aria-valuetext={steps > 0 ? describe(shown ?? steps - 1) : 'Nothing yet'}
      onPointerMove={follow}
      onPointerDown={follow}
      onPointerLeave={() => setStep(null)}
      onBlur={() => setStep(null)}
      onKeyDown={press}
      style={{ height }}
      // A finger moving up or down still scrolls the page.
      className="relative w-full touch-pan-y rounded-lg select-none"
    >
      {width > 0 && (
        <svg width={width} height={height} aria-hidden="true" className="block overflow-visible">
          {children(width, shown)}
        </svg>
      )}
      {shown !== null && width > 0 && (
        <div
          aria-hidden="true"
          style={x > width / 2 ? { right: width - x + 10 } : { left: x + 10 }}
          className="pointer-events-none absolute top-1 z-10 grid max-w-[60%] gap-0.5 rounded-xl border border-line bg-deep px-3 py-2 text-sm shadow-xl"
        >
          {tip(shown)}
        </div>
      )}
    </div>
  );
}

/** A name with a line or a block of its colour beside it. The words themselves stay in plain ink. */
export function Key({ colour, children }: { colour: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="h-1 w-3.5 shrink-0 rounded-full"
        style={{ background: colour }}
      />
      {children}
    </span>
  );
}
