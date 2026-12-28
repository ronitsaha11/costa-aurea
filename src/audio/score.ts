/** "Costa Aurea", the game's own tune, as plain note data. Pitches are MIDI numbers, times are sixteenths. */
export const BPM = 116;
export const STEPS = 16;

export interface Chord { bass: number; notes: readonly number[] }
const Dm9: Chord = { bass: 38, notes: [53, 57, 60, 64] }, Bb9: Chord = { bass: 34, notes: [53, 57, 60, 62] }, Gm7: Chord = { bass: 43, notes: [53, 58, 62, 67] };
const Csus: Chord = { bass: 36, notes: [53, 58, 62, 65] }, A7: Chord = { bass: 33, notes: [55, 61, 64, 69] }, F9: Chord = { bass: 41, notes: [53, 55, 57, 60] };
const CE: Chord = { bass: 40, notes: [52, 55, 60, 62] }, Am7: Chord = { bass: 33, notes: [52, 55, 60, 64] }, C: Chord = { bass: 36, notes: [52, 55, 60, 62] };

/** One chord a bar: a dark, patient first half, then a brighter climb that leads back. */
export const CHORDS: readonly Chord[] = [
  Dm9, Dm9, Bb9, Bb9, Gm7, Gm7, Csus, A7,
  Dm9, Dm9, Bb9, Bb9, Gm7, Gm7, Csus, C,
  F9, CE, Dm9, Bb9, Gm7, Am7, Bb9, C,
  F9, CE, Dm9, Bb9, Gm7, Am7, Bb9, A7,
];

export type Note = readonly [step: number, pitch: number, length: number];
/** The melody rests through the first eight bars. */
export const MELODY: Readonly<Record<number, readonly Note[]>> = {
  8: [[4, 69, 2], [6, 72, 2], [8, 74, 6]], 9: [[2, 72, 2], [4, 69, 4], [10, 67, 2], [12, 69, 4]],
  10: [[4, 65, 2], [6, 69, 2], [8, 72, 6]], 11: [[2, 70, 2], [4, 69, 8]],
  12: [[4, 70, 2], [6, 74, 2], [8, 77, 6]], 13: [[2, 76, 2], [4, 74, 4], [10, 72, 2], [12, 70, 4]],
  14: [[0, 72, 6], [6, 74, 2], [8, 77, 8]], 15: [[0, 76, 6], [6, 74, 2], [8, 72, 4], [12, 76, 4]],
  16: [[0, 77, 6], [6, 76, 2], [8, 72, 8]], 17: [[2, 74, 2], [4, 76, 4], [8, 79, 6]],
  18: [[0, 77, 2], [2, 76, 6], [8, 74, 8]], 19: [[4, 69, 2], [6, 72, 2], [8, 74, 8]],
  20: [[0, 74, 4], [4, 72, 2], [6, 70, 6], [12, 72, 4]], 21: [[0, 76, 6], [6, 72, 2], [8, 69, 8]],
  22: [[0, 70, 4], [4, 72, 4], [8, 74, 4], [12, 77, 4]], 23: [[0, 79, 10], [12, 76, 4]],
  24: [[0, 81, 6], [6, 79, 2], [8, 77, 8]], 25: [[2, 76, 2], [4, 79, 4], [8, 76, 6]],
  26: [[0, 77, 2], [2, 76, 6], [8, 74, 4], [12, 69, 4]], 27: [[0, 72, 6], [6, 74, 10]],
  28: [[0, 74, 4], [4, 77, 4], [8, 82, 8]], 29: [[0, 81, 6], [6, 79, 2], [8, 76, 8]],
  30: [[0, 77, 4], [4, 76, 4], [8, 74, 4], [12, 72, 4]], 31: [[0, 73, 12]],
};

/** Bass line within a bar: step, octaves above the root, length, accent. */
export const BASS = [[0, 0, 2, 1], [3, 1, 1, 0.7], [4, 0, 2, 0.8], [6, 1, 2, 0.85], [8, 0, 2, 0.95], [11, 0, 1, 0.7], [12, 1, 2, 0.85], [14, 0, 2, 0.75]] as const;
/** Which note of the chord the arpeggio picks on each sixteenth; -1 rests. */
export const ARP = [0, 2, 3, 1, -1, 3, 2, -1, 0, 2, 3, 1, 3, -1, 2, 3] as const;
/** Off-beat stabs of the electric piano. */
export const STABS = [[2, 2, 0.8], [7, 1, 0.6], [10, 3, 0.9]] as const;

export type Hit = 'kick' | 'clap' | 'hat' | 'open' | 'shaker' | 'crash';
/** Drums on one step of one bar, each with its loudness. */
export function drums(bar: number, step: number): [Hit, number][] {
  const hits: [Hit, number][] = [], lastOfEight = bar % 8 === 7;
  if (step % 4 === 0 && !(lastOfEight && step === 12)) hits.push(['kick', 1]);
  if (step === 4 || step === 12) hits.push(['clap', 0.85]);
  if (lastOfEight && step >= 12) hits.push(['clap', 0.35 + (step - 12) * 0.16]);
  if (step % 4 === 2) hits.push(['open', 0.7]); else hits.push(['hat', step % 2 ? 0.3 : 0.5]);
  hits.push(['shaker', step % 4 === 0 ? 0.6 : 0.35]);
  if (step === 0 && bar % 8 === 0) hits.push(['crash', 0.8]);
  return hits;
}
