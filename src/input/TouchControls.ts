import { clamp } from '../core/math';
import type { Input } from './Input';

/** On-screen controls: an analogue steering pad under the left thumb, pedals under the right. */
export class TouchControls {
  readonly root = document.createElement('div');

  constructor(input: Input) {
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="t-steer"><i></i><span class="t-knob"></span></div>
      <button class="t-btn t-nitro">Nitro</button><button class="t-btn t-drift">Drift</button>
      <button class="t-btn t-brake">Brake</button><button class="t-btn t-gas">Gas</button>`;
    const q = (s: string) => this.root.querySelector<HTMLElement>(s)!;
    const pad = q('.t-steer'), knob = q('.t-knob');
    let active = -1;
    const steer = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect(), x = clamp((e.clientX - r.left - r.width / 2) / (r.width * 0.34), -1, 1);
      input.touch.steer = Math.sign(x) * Math.abs(x) ** 1.25;
      knob.style.transform = `translateX(${x * r.width * 0.34}px)`;
    };
    pad.addEventListener('pointerdown', (e) => { active = e.pointerId; pad.setPointerCapture(active); steer(e); });
    pad.addEventListener('pointermove', (e) => e.pointerId === active && steer(e));
    const release = (e: PointerEvent) => {
      if (e.pointerId !== active) return;
      active = -1; input.touch.steer = 0; knob.style.transform = '';
    };
    pad.addEventListener('pointerup', release);
    pad.addEventListener('pointercancel', release);
    const hold = (sel: string, key: 'throttle' | 'brake' | 'handbrake' | 'nitro') => {
      const b = q(sel);
      const set = (on: boolean) => { input.touch[key] = on; b.classList.toggle('on', on); };
      b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); set(true); });
      b.addEventListener('pointerup', () => set(false));
      b.addEventListener('pointercancel', () => set(false));
    };
    hold('.t-gas', 'throttle'); hold('.t-brake', 'brake'); hold('.t-drift', 'handbrake'); hold('.t-nitro', 'nitro');
  }
}
