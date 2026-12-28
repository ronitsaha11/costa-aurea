import { clamp01 } from './math';
import { storage } from './storage';

export interface Settings {
  /** 0..1 */
  music: number; effects: number;
  graphics: 'auto' | 'high' | 'medium' | 'low';
  units: 'kmh' | 'mph';
  shake: boolean; blur: boolean;
  /** Driving help. It only works the pedals, like a second driver; the car itself never changes. */
  autoThrottle: boolean; brakeHelp: boolean;
}
export const DEFAULTS: Settings = { music: 0.6, effects: 0.8, graphics: 'auto', units: 'kmh', shake: true, blur: true, autoThrottle: false, brakeHelp: false };
const CHOICES = { graphics: ['auto', 'high', 'medium', 'low'], units: ['kmh', 'mph'] } as const;

/** Keeps only values this version understands, so an old or damaged save can never break the game. */
export function sanitize(raw: unknown): Settings {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, out = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = from[key];
    if (typeof v !== typeof DEFAULTS[key]) continue;
    if (typeof v === 'number') { if (Number.isFinite(v)) Object.assign(out, { [key]: clamp01(v) }); }
    else if (typeof v === 'boolean' || (CHOICES[key as keyof typeof CHOICES] as readonly unknown[]).includes(v)) Object.assign(out, { [key]: v });
  }
  return out;
}
export const loadSettings = () => sanitize(storage.get('settings', null));
export const saveSettings = (s: Settings) => storage.set('settings', s);
