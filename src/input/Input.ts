import { clamp } from '../core/math';
import { neutralControls, type VehicleControls } from '../vehicle/VehicleControls';

export type InputAction = 'pause' | 'reset' | 'mute';

const KEYS: Record<string, 'left' | 'right' | 'up' | 'down' | 'handbrake' | 'nitro'> = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  Space: 'handbrake', ShiftLeft: 'nitro', ShiftRight: 'nitro', KeyE: 'nitro',
};
const ACTIONS: Record<string, InputAction> = { Escape: 'pause', KeyP: 'pause', KeyR: 'reset', KeyM: 'mute' };

/** Merges keyboard, touch and gamepad into one VehicleControls. */
export class Input {
  readonly controls = neutralControls();
  readonly touch = { steer: 0, throttle: false, brake: false, handbrake: false, nitro: false };
  onAction: (action: InputAction) => void = () => {};
  onFirstTouch: () => void = () => {};
  private readonly held = new Set<string>();
  private padPause = false;

  constructor() {
    const typing = (e: Event) => e.target instanceof HTMLInputElement && e.target.type === 'text';
    addEventListener('keydown', (e) => {
      if (typing(e) && e.code !== 'Escape') return;
      // Portals embed the game in a page that would otherwise scroll.
      if (/^(Arrow|Space)/.test(e.code) && !(e.target instanceof HTMLInputElement)) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      if (ACTIONS[e.code]) this.onAction(ACTIONS[e.code]);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => this.release());
    addEventListener('wheel', (e) => { if (!(e.target as Element).closest?.('.settings')) e.preventDefault(); }, { passive: false });
    addEventListener('contextmenu', (e) => { if (!typing(e)) e.preventDefault(); });
    const first = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      removeEventListener('pointerdown', first, true);
      this.onFirstTouch();
    };
    addEventListener('pointerdown', first, true);
  }

  release() {
    this.held.clear();
    Object.assign(this.touch, { steer: 0, throttle: false, brake: false, handbrake: false, nitro: false });
  }

  private is(action: string) {
    for (const code of this.held) if (KEYS[code] === action) return 1;
    return 0;
  }

  read(): VehicleControls {
    const c = this.controls, t = this.touch;
    let steer = this.is('right') - this.is('left') + t.steer;
    let throttle = Math.max(this.is('up'), +t.throttle), brake = Math.max(this.is('down'), +t.brake);
    let handbrake = !!this.is('handbrake') || t.handbrake, nitro = !!this.is('nitro') || t.nitro;
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (pad) {
      const x = pad.axes[0], dead = 0.12;
      if (Math.abs(x) > dead) steer += Math.sign(x) * ((Math.abs(x) - dead) / (1 - dead)) ** 1.4;
      throttle = Math.max(throttle, pad.buttons[7].value);
      brake = Math.max(brake, pad.buttons[6].value);
      handbrake ||= pad.buttons[0].pressed;
      nitro ||= pad.buttons[2].pressed || pad.buttons[5].pressed;
      if (pad.buttons[9].pressed && !this.padPause) this.onAction('pause');
      this.padPause = pad.buttons[9].pressed;
    }
    c.steer = clamp(steer, -1, 1); c.throttle = throttle; c.brake = brake; c.handbrake = handbrake; c.nitro = nitro;
    return c;
  }
}
