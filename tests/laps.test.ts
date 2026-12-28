import { describe, expect, it } from 'vitest';
import { formatTime, LapTracker } from '../src/game/LapTracker';
import { Track } from '../src/track/Track';
import { costaAurea } from '../src/track/tracks/costaAurea';

const track = new Track(costaAurea);
const travel = (laps: LapTracker, from: number, metres: number, speed = 60, dt = 1 / 120) => {
  const events = [];
  for (let d = 0; Math.abs(d) < Math.abs(metres); d += Math.sign(metres) * speed * dt) {
    const e = laps.update(from + d, dt);
    if (e) events.push(e);
  }
  return events;
};

describe('LapTracker', () => {
  it('counts a full lap with every checkpoint and an accurate time', () => {
    const laps = new LapTracker(track);
    laps.reset(track.startS);
    const events = travel(laps, track.startS, track.length + 5);
    expect(events.filter((e) => e.type === 'checkpoint')).toHaveLength(costaAurea.checkpoints - 1);
    const lap = events.find((e) => e.type === 'lap')!;
    expect(lap.time).toBeCloseTo(track.length / 60, 1);
    expect(laps.lap).toBe(2);
  });
  it('gives nothing for reversing over the line, and flags wrong way', () => {
    const laps = new LapTracker(track);
    laps.reset(track.startS);
    expect(travel(laps, track.startS, -60)).toHaveLength(0);
    expect(laps.wrongWay).toBe(true);
    expect(travel(laps, track.startS - 60, 90)).toHaveLength(0);
    expect(laps.lap).toBe(1);
    expect(laps.wrongWay).toBe(false);
  });
  it('starts the clock at the line, not on the grid', () => {
    const laps = new LapTracker(track);
    laps.reset(track.startS - 14);
    expect(travel(laps, track.startS - 14, 13)).toHaveLength(0);
    expect(laps.time).toBe(0);
    const events = travel(laps, track.startS - 1, track.length + 5);
    const done = events.filter((e) => e.type === 'lap');
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ lap: 1, best: true });
    expect(done[0].time).toBeCloseTo(track.length / 60, 1);
  });
  it('formats times', () => {
    expect(formatTime(62.5)).toBe('1:02.500');
    expect(formatTime(59.9996)).toBe('1:00.000');
    expect(formatTime(Infinity)).toBe('--:--.---');
  });
});
