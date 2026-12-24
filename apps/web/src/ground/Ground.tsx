import { useEffect, useRef } from 'react';
import { useLive } from '../lib/live.ts';
import { GroundScene } from './scene.ts';

export function Ground({ className, quiet }: { className?: string; quiet: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef<GroundScene>(null);

  useEffect(() => {
    if (!canvas.current) return;
    const scene = new GroundScene(canvas.current);
    current.current = scene;
    scene.resize();
    const observer = new ResizeObserver(() => scene.resize());
    observer.observe(canvas.current);

    const currentInnings = () => {
      const { view } = useLive.getState();
      const innings = view?.balls.at(-1)?.innings;
      scene.setInnings(view?.balls.filter((ball) => ball.innings === innings) ?? []);
    };
    currentInnings();
    const stop = useLive.subscribe((now, before) => {
      if (now.inPlay && now.inPlay !== before.inPlay) scene.play(now.inPlay);
      // The view changed without a ball being played: a first load, or catching up after a gap.
      else if (!now.inPlay && now.view !== before.view) currentInnings();
    });
    return () => {
      stop();
      observer.disconnect();
      scene.destroy();
    };
  }, []);

  useEffect(() => current.current?.setQuiet(quiet), [quiet]);

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label="The ground, showing where each ball of the innings was hit"
      className={className}
    />
  );
}
