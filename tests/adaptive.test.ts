import { expect, it } from 'vitest';
import { AdaptiveResolution } from '../src/fx/AdaptiveResolution';

const simulate = (seconds: number, frameTime: (scale: number) => number) => {
  const a = new AdaptiveResolution();
  let low = 1, below = 0;
  for (let t = 0; t < seconds;) { const dt = frameTime(a.scale); a.update(dt); t += dt; low = Math.min(low, a.scale); if (a.scale < 1) below += dt; }
  return { scale: a.scale, low, share: below / seconds };
};
const vsync = (work: number) => Math.ceil((work * 60) - 1e-6) / 60;

it('reaches 60 fps on a GPU-bound device', () => {
  const work = (s: number) => 0.004 + 0.018 * s * s;
  const r = simulate(30, (s) => vsync(work(s)));
  expect(work(r.scale)).toBeLessThan(1 / 60);
  expect(r.scale).toBeGreaterThanOrEqual(0.55);
});
it('keeps full resolution when the display is capped at 30 fps', () => {
  const r = simulate(120, () => 1 / 30);
  expect(r.scale).toBe(1);
  expect(r.share).toBeLessThan(0.08);
});
it('leaves a fast device alone', () => {
  expect(simulate(30, () => 1 / 144).low).toBe(1);
});
