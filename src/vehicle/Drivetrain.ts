import { clamp, damp, lerp } from '../core/math';

const SHIFT_UP = [17, 29, 42, 55, 68, 81, Infinity];
const TOP = [19, 32, 46, 60, 74, 88, 110];

/** Gear and rev model for sound and dashboard only; it never affects how the car drives. */
export class Drivetrain {
  gear = 1;
  /** 0 idle .. 1 redline */
  revs = 0;
  shifted = false;
  /** Electric cars have one gear, so their note climbs without a break. */
  single = false;
  private cooldown = 0;

  update(speed: number, throttle: number, slipping: boolean, dt: number) {
    this.shifted = false;
    this.cooldown -= dt;
    const v = Math.abs(speed);
    if (speed < -0.5) this.gear = -1;
    else {
      if (this.gear < 1) this.gear = 1;
      if (this.single) this.gear = 1;
      else if (this.cooldown <= 0) {
        if (v > SHIFT_UP[this.gear - 1]) this.shift(1);
        else if (this.gear > 1 && v < SHIFT_UP[this.gear - 2] * 0.82) this.shift(-1);
      }
    }
    const top = this.single ? TOP[TOP.length - 1] : TOP[Math.max(this.gear, 1) - 1];
    const free = v < 1 ? throttle * 0.55 : 0;
    const target = clamp(Math.max(0.12, v / top, free) + (slipping ? 0.07 : 0), 0, 1.02);
    this.revs = damp(this.revs, target, lerp(9, 16, throttle), dt);
  }

  private shift(d: number) {
    this.gear += d;
    this.cooldown = 0.22;
    this.shifted = d > 0;
  }
}
