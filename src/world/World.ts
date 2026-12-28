import { Scene, Vector3, type WebGLRenderer } from 'three';
import { HeatHaze } from '../fx/HeatHaze';
import type { Quality } from '../fx/quality';
import { Ripples } from '../fx/Ripples';
import { SmokeVolume } from '../fx/SmokeVolume';
import type { Surroundings } from '../fx/Surroundings';
import { type DustyRoom, Volumetrics } from '../fx/Volumetrics';
import type { Track } from '../track/Track';
import { Atmosphere } from './Atmosphere';
import { wind } from './foliage';
import { Ground } from './Ground';
import { createNoiseTextures } from './noiseTextures';
import { Ocean } from './Ocean';
import { createProps } from './props';
import { createRoad } from './RoadMesh';
import { RoadSurface } from './roadSurface';
import { showDetails } from './scatter';
import { bakeSurfaces } from './surfaces';
import { createTerrain } from './Terrain';

export type World = Awaited<ReturnType<typeof buildWorld>>;

/** Dusty air hangs in the tunnel, where low sun between the columns shows it best. */
function dustyAir(track: Track): DustyRoom {
  const zone = track.def.zones.find((z) => z.kind === 'tunnel');
  const a = zone ? track.controlS[zone.from] : 0, b = zone ? track.controlS[zone.to] : 0, bends = 7;
  const path = Array.from({ length: bends }, (_, i) => track.pointAt(a + ((b - a) * i) / (bends - 1), 0, new Vector3()));
  if (!zone) for (const p of path) p.y = -1000;
  return { path, half: track.halfWidth + 2, high: 7 };
}

/** Builds the complete scenery for a track. Nothing here is needed by physics or tests. */
export async function buildWorld(track: Track, gl: WebGLRenderer, quality: Quality, surroundings: Surroundings, step: (fraction: number) => Promise<void>) {
  const scene = new Scene(), noise = createNoiseTextures(), surfaces = bakeSurfaces(gl, quality.surfaces), ground = new Ground(track);
  const atmosphere = new Atmosphere(scene, track.def, quality.cascades);
  atmosphere.bake(gl, quality.skySize);
  const ripples = new Ripples(gl, quality.ripples), surface = new RoadSurface(track);
  const smoke = new SmokeVolume(...quality.smoke), haze = new HeatHaze(noise.detail);
  const volumetrics = new Volumetrics(quality.volume, atmosphere.shadows, smoke, atmosphere.sunDirection, atmosphere.sunColor, dustyAir(track));
  await step(0.2);
  const terrain = createTerrain(ground, noise, surfaces, quality.terrainCell);
  const ocean = new Ocean(atmosphere, noise, terrain.heightMap, scene, ripples);
  scene.add(terrain.group, ocean.mesh);
  await step(0.55);
  scene.add(createRoad(track, ground, noise, { gl, surfaces, surface, ripples, surroundings, quality }));
  await step(0.75);
  scene.add(createProps(track, ground, surfaces, atmosphere.sunDirection, quality.density, ripples, surroundings));
  // Scenery never moves, so skip rebuilding its matrices every frame.
  scene.updateMatrixWorld(true);
  scene.traverse((o) => { if (o.type !== 'Scene' && !o.type.includes('Light') && o.type !== 'Object3D') o.matrixAutoUpdate = false; });
  await step(1);
  return {
    scene, noise, atmosphere, ripples, surface, smoke, air: { volumetrics, haze },
    /** `at` is where the player is: water ripples in detail there. */
    update(dt: number, at: Vector3) { wind.value += dt; ripples.update(dt, at.x, at.z); ocean.update(dt); showDetails(at); },
  };
}
