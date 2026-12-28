import type { CascadeSpec } from './Cascades';
import type { VolumeQuality } from './Volumetrics';

/** Every level has every effect; they differ in how finely each is computed. */
export interface Quality {
  name: 'high' | 'medium' | 'low';
  maxPixelRatio: number; msaa: number; bloomLevels: number; density: number; terrainCell: number; skySize: number;
  /** Sun shadow maps, nearest first. */
  cascades: CascadeSpec[];
  /** Local reflections: pixels per side, how many frames pass between two sides, and how far they see in metres. */
  reflections: { size: number; every: number; far: number };
  /** Relief of the road: texture pixels, search steps, and how far it reaches in metres. */
  relief: { map: number; steps: number; reach: number };
  volume: VolumeQuality;
  /** Smoke grid: cells along the ground and upwards, metres per cell, number of puffs. */
  smoke: [side: number, high: number, cell: number, puffs: number];
  ripples: number;
  /** Pixels per side of the stone, plaster, tile and turf textures. */
  surfaces: number;
  blurTaps: number;
}

export const QUALITY: Record<Quality['name'], Quality> = {
  high: {
    name: 'high', maxPixelRatio: 1.5, msaa: 4, bloomLevels: 6, density: 1, terrainCell: 10, skySize: 1024,
    cascades: [{ extent: 15, ahead: 9, map: 2048, radius: 1.6, every: 1 }, { extent: 62, ahead: 46, map: 2048, radius: 2.2, every: 2 }, { extent: 230, ahead: 180, map: 2048, radius: 2.6, every: 4 }],
    reflections: { size: 256, every: 1, far: 420 }, relief: { map: 2048, steps: 26, reach: 48 }, volume: { scale: 0.5, raySteps: 16, smokeSteps: 26 },
    smoke: [64, 16, 0.42, 360], ripples: 256, surfaces: 1024, blurTaps: 12,
  },
  medium: {
    name: 'medium', maxPixelRatio: 1.25, msaa: 2, bloomLevels: 5, density: 0.7, terrainCell: 12.5, skySize: 1024,
    cascades: [{ extent: 14, ahead: 8, map: 1024, radius: 1.5, every: 1 }, { extent: 56, ahead: 42, map: 1536, radius: 2.1, every: 2 }, { extent: 210, ahead: 165, map: 1024, radius: 2, every: 8 }],
    reflections: { size: 128, every: 2, far: 240 }, relief: { map: 1024, steps: 16, reach: 34 }, volume: { scale: 0.35, raySteps: 11, smokeSteps: 18 },
    smoke: [56, 14, 0.48, 260], ripples: 256, surfaces: 512, blurTaps: 9,
  },
  low: {
    name: 'low', maxPixelRatio: 1, msaa: 2, bloomLevels: 4, density: 0.42, terrainCell: 16, skySize: 512,
    cascades: [{ extent: 13, ahead: 8, map: 768, radius: 1.2, every: 1 }, { extent: 80, ahead: 62, map: 1024, radius: 1.6, every: 4 }],
    reflections: { size: 64, every: 4, far: 160 }, relief: { map: 1024, steps: 8, reach: 18 }, volume: { scale: 0.34, raySteps: 7, smokeSteps: 10 },
    smoke: [40, 12, 0.6, 150], ripples: 128, surfaces: 512, blurTaps: 6,
  },
};
