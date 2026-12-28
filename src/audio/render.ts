import type { EngineVoice } from '../vehicle/carCatalog';
import { backfire, BANDS, engineLoop } from './engineSound';
import { DRUMS, INSTRUMENTS } from './instruments';
import { SAMPLES, type SampleName } from './samples';
import type { Hit } from './score';

export type InstrumentName = keyof typeof INSTRUMENTS;
/** `popN` is a backfire; `engine/<voice>/<band>/<load>` is one engine loop. */
export type SoundName = SampleName | Hit | InstrumentName | `pop${number}` | `engine/${EngineVoice}/${number}/${0 | 1}`;
export interface Sound { samples: Float32Array; /** Engine loops only: revs at which it was made. */ rpm: number }

export const POPS = 4;
export const ALL_SOUNDS = [...Object.keys(SAMPLES), ...Object.keys(DRUMS), ...Object.keys(INSTRUMENTS), ...Array.from({ length: POPS }, (_, i) => `pop${i}`)] as SoundName[];

/** Computes any sound from its name. */
export function render(name: SoundName): Sound {
  const [kind, voice, band, load] = name.split('/');
  if (kind === 'engine') return engineLoop(voice as EngineVoice, BANDS[Number(band)], Number(load) as 0 | 1);
  if (name in SAMPLES) return { samples: SAMPLES[name as SampleName](), rpm: 0 };
  if (name in DRUMS) return { samples: DRUMS[name as Hit](), rpm: 0 };
  if (name in INSTRUMENTS) return { samples: INSTRUMENTS[name as InstrumentName].render(), rpm: 0 };
  return { samples: backfire(Number(name.slice(3)) + 1), rpm: 0 };
}
