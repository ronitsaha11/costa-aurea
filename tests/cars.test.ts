import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RIVALS } from '../src/game/roster';
import { CARS } from '../src/vehicle/carCatalog';
import { VEHICLE_SPEC as SPEC } from '../src/vehicle/VehicleSpec';

const MATERIALS = ['paint', 'glass', 'gloss', 'matte', 'carbon', 'rim', 'tyre', 'disc', 'caliper', 'chrome', 'light_front', 'light_rear'];

/** Reads the scene description of a GLB without decoding its geometry. */
function readModel(path: string) {
  const file = readFileSync(`public/${path}`);
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString('utf8'));
  let triangles = 0;
  for (const node of json.nodes) if (node.mesh !== undefined) for (const p of json.meshes[node.mesh].primitives) triangles += json.accessors[p.indices].count / 3;
  const find = (name: string) => json.nodes.find((n: { name: string }) => n.name === name);
  return { bytes: file.length, triangles, find, nodes: json.nodes, materials: json.materials.map((m: { name: string }) => m.name) as string[] };
}

describe.each(CARS)('$name', (def) => {
  it.each([['full', def.model, 60_000, 520_000], ['light', def.lightModel, 13_000, 220_000]])('has a usable %s model', (_, path, maxTriangles, maxBytes) => {
    expect(existsSync(`public/${path}`)).toBe(true);
    const model = readModel(path);
    expect(model.triangles).toBeLessThan(maxTriangles);
    expect(model.bytes).toBeLessThan(maxBytes);
    for (const name of model.materials) expect(MATERIALS).toContain(name);
    // Wheels sit exactly where the shared physics car has them, whatever the body looks like.
    for (const [tag, side, end] of [['FL', 1, 1], ['FR', -1, 1], ['RL', 1, -1], ['RR', -1, -1]] as const) {
      const hub = model.find(`hub_${tag}`), wheel = model.find(`wheel_${tag}`);
      expect(hub.children).toContain(model.nodes.indexOf(wheel));
      expect(Math.abs(hub.translation[0] - (side * SPEC.trackWidth) / 2)).toBeLessThan(0.02);
      expect(hub.translation[1]).toBeCloseTo(SPEC.wheelRadius, 2);
      expect(hub.translation[2]).toBeCloseTo((end * SPEC.wheelBase) / 2, 2);
    }
  });

  it('has distinct paints and one to four flame points', () => {
    expect(new Set(def.paints.map((p) => p.id)).size).toBe(def.paints.length);
    expect(def.exhausts.length).toBeGreaterThan(0);
    expect(def.exhausts.length).toBeLessThanOrEqual(4);
  });
});

it('gives every opponent a car that exists, and puts every model on the grid', () => {
  const ids = CARS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(RIVALS.map((r) => r.model))).toEqual(new Set(ids));
});
