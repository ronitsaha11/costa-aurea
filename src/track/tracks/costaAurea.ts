import type { TrackDefinition } from '../TrackDefinition';

/** Golden-hour coastal circuit: seafront straight, headland climb, gallery tunnel, hill esses, city. */
export const costaAurea: TrackDefinition = {
  id: 'costa-aurea',
  name: 'Costa Aurea',
  halfWidth: 8.5,
  startFraction: 0.045,
  checkpoints: 12,
  points: [
    [-440, 0, 6], //         0 seafront straight
    [-280, 0, 6],
    [-120, 0, 6],
    [40, 0, 6],
    [200, 0, 6.5], //        4
    [340, 14, 8], //         5 headland sweeps
    [470, 52, 11],
    [600, 44, 15],
    [710, -30, 20], //       8
    [790, -140, 26],
    [812, -270, 32], //     10
    [762, -385, 37],
    [660, -440, 40], //     12 gallery tunnel
    [540, -446, 41],
    [430, -412, 40], //     14 hill esses
    [330, -372, 38],
    [225, -412, 36],
    [180, -520, 33], //     17 climb to the hairpin
    [150, -628, 30],
    [92, -668, 28.5], //    19 hairpin
    [42, -622, 27],
    [20, -520, 23], //      21
    [-30, -425, 18],
    [-120, -388, 14],
    [-220, -390, 13], //   24 city boulevard
    [-350, -400, 9],
    [-480, -390, 7],
    [-600, -340, 6], //     27
    [-672, -240, 6],
    [-680, -125, 6], //     29
    [-620, -30, 6],
    [-535, 0, 6], //        31
  ],
  coast: [
    [-2600, 220], [-1700, 170], [-1200, 110], [-900, 60], [-620, 42], [-440, 34], [-120, 32],
    [200, 34], [330, 56], [470, 104], [610, 104], [720, 60], [830, -60], [880, -160], [890, -290],
    [870, -420], [900, -600], [1010, -800], [1250, -1050], [1700, -1300], [2600, -1500],
  ],
  sun: { azimuth: 33, elevation: 13 },
  zones: [
    { kind: 'promenade', from: 0, to: 4 },
    { kind: 'tunnel', from: 12, to: 13 },
    { kind: 'hills', from: 14, to: 23 },
    { kind: 'city', from: 24, to: 30 },
  ],
};
