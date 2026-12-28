/** Everything that makes one track different from another. Pure data: no code, no Three.js. */
export interface TrackDefinition {
  id: string;
  name: string;
  /** Closed centre line, [x, z, elevation] in metres, in driving order. +X east, +Z south. */
  points: [number, number, number][];
  /** Half of the drivable asphalt width, metres. */
  halfWidth: number;
  /** Start/finish line position as a fraction of a lap. */
  startFraction: number;
  /** Number of evenly spaced checkpoints a lap must pass in order. */
  checkpoints: number;
  /** Shoreline, west to east; land lies to the left (north) of the direction of travel. */
  coast: [number, number][];
  /** Direction towards the sun: azimuth from +X towards +Z, and elevation, in degrees. */
  sun: { azimuth: number; elevation: number };
  /** Themed stretches, addressed by the index of the control points they start and end at. */
  zones: { kind: 'tunnel' | 'city' | 'promenade' | 'hills'; from: number; to: number }[];
}
