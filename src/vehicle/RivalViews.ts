import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, type Material, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, type Object3D, type PerspectiveCamera, Quaternion, type Scene, Sphere, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { damp, lerp, smoothstep } from '../core/math';
import { contactShadow, exhaustFlame, layOnRoad } from '../fx/carMaterials';
import { FLAKE_ATTRIBUTE, flakePaint } from '../fx/flakePaint';
import type { HeatHaze } from '../fx/HeatHaze';
import { MOVING } from '../fx/ObjectVelocity';
import type { Surroundings } from '../fx/Surroundings';
import type { NoiseTextures } from '../world/noiseTextures';
import { type CarDefinition, CARS } from './carCatalog';
import { loadCarModel } from './CarView';
import type { Vehicle } from './Vehicle';
import { VEHICLE_SPEC as SPEC } from './VehicleSpec';

const WHEELS = 4;
/** Farther than this a car is a speck in the haze. */
const DRAW_DISTANCE = 900;
/** Cars this close are drawn even when behind the camera, because their shadows reach into view. */
const SHADOW_REACH = 45;

/** Source materials folded into a few shared ones, with their colour baked into the vertices. */
const LOOK: Record<string, { into: 'paint' | 'gloss' | 'dull' | 'front' | 'rear'; color: number }> = {
  paint: { into: 'paint', color: 0xffffff },
  glass: { into: 'gloss', color: 0x0a0d11 }, gloss: { into: 'gloss', color: 0x08080a }, chrome: { into: 'gloss', color: 0x8a857d }, rim: { into: 'gloss', color: 0x6d7076 },
  matte: { into: 'dull', color: 0x07070a }, carbon: { into: 'dull', color: 0x15161a }, tyre: { into: 'dull', color: 0x0e0e10 }, disc: { into: 'dull', color: 0x4a4a4e }, caliper: { into: 'dull', color: 0xd99a1c },
  light_front: { into: 'front', color: 0xffffff }, light_rear: { into: 'rear', color: 0xffffff },
};

interface Rival { car: Vehicle; paint: Color; steer: number; tail: number; flame: number; /** Body and wheels where they were last frame, for motion blur. */ before: Matrix4[]; seen: boolean }
interface Entry { car: Vehicle; color: string; model: string }

const sharedMaterials = (surroundings: Surroundings) => {
  const std = (o: object) => new MeshStandardMaterial({ vertexColors: true, ...o });
  return {
    paint: surroundings.patch(flakePaint(new MeshPhysicalMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.78 }), { value: 0.75 })),
    gloss: surroundings.patch(std({ metalness: 0.4, roughness: 0.12, envMapIntensity: 1.2 })),
    dull: std({ roughness: 0.7, side: 2 }),
    front: new MeshBasicMaterial({ color: new Color(0.85, 0.94, 1).multiplyScalar(1.7) }),
    rear: new MeshBasicMaterial({ color: 0xffffff }),
  } as Record<string, Material>;
};

/** All opponents, whatever they drive: one RivalViews for each car model on the grid. */
export class RivalField {
  private constructor(private readonly groups: Map<string, RivalViews>) {}

  /** Friends may all pick the same car, so there is room for `max` of each. */
  static async load(max: number, scene: Scene, noise: NoiseTextures, surroundings: Surroundings) {
    const materials = sharedMaterials(surroundings);
    return new RivalField(new Map(await Promise.all(CARS.map(async (def) =>
      [def.id, await RivalViews.load(def, scene, noise, max, materials)] as const))));
  }

  /** Which cars to draw; an empty list hides them all. */
  show(cars: Entry[]) {
    for (const [id, group] of this.groups) group.show(cars.filter((c) => c.model === id));
  }

  sync(alpha: number, dt: number, camera: PerspectiveCamera, player: Vector3, haze: HeatHaze) {
    for (const group of this.groups.values()) group.sync(alpha, dt, camera, player, haze);
  }

  /** Bodies and wheels, for the motion blur. */
  get movers() { return [...this.groups.values()].flatMap((g) => g.solid); }
}

/**
 * Every opponent in one car model, drawn together: low detail and instanced, so several cars cost as
 * many draw calls as one. The player's own car uses the full model in CarView.
 */
class RivalViews {
  private rivals: Rival[] = [];
  private readonly body: InstancedMesh[] = [];
  private readonly wheels: InstancedMesh[] = [];
  private readonly paint: InstancedMesh;
  private readonly tail: InstancedMesh;
  private readonly shadow: InstancedMesh;
  private readonly flames: InstancedMesh;
  private readonly flameMaterial;
  private readonly hubs: Vector3[];
  private time = 0;
  private readonly frustum = new Frustum();
  private readonly bounds = new Sphere(new Vector3(), 3);
  private readonly root = new Matrix4();
  private readonly part = new Matrix4();
  private readonly spin = new Matrix4();
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly up = new Vector3();
  private readonly color = new Color();
  private readonly back = new Vector3();

  static async load(def: CarDefinition, scene: Scene, noise: NoiseTextures, max: number, materials: Record<string, Material>) {
    return new RivalViews(await loadCarModel(def.lightModel), def, scene, noise, max, materials);
  }

  private constructor(model: Object3D, private readonly def: CarDefinition, scene: Scene, noise: NoiseTextures, max: number, materials: Record<string, Material>) {
    model.updateMatrixWorld(true);
    this.hubs = ['FL', 'FR', 'RL', 'RR'].map((tag) => new Vector3().setFromMatrixPosition(model.getObjectByName(`hub_${tag}`)!.matrixWorld));

    const add = (geometry: BufferGeometry, material: Material, count: number, shadow: boolean, receives = true) => {
      const m = new InstancedMesh(geometry, material, count);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.frustumCulled = false; // culled per car in sync()
      m.castShadow = shadow; m.receiveShadow = receives;
      m.count = 0;
      m.visible = false;
      scene.add(m);
      if (receives) {
        geometry.setAttribute('aBefore', new InstancedBufferAttribute(new Float32Array(count * 16), 16).setUsage(DynamicDrawUsage));
        m.layers.enable(MOVING);
      }
      return m;
    };
    const body = collect(model.getObjectByName('body')!, new Matrix4());
    for (const [name, geometry] of body) this.body.push(add(geometry, materials[name], max, name === 'paint' || name === 'dull'));
    const named = (name: string) => this.body[[...body.keys()].indexOf(name)];
    this.paint = named('paint'); this.tail = named('rear');
    for (const m of [this.paint, this.tail]) m.setColorAt(0, new Color(1, 1, 1));

    // One wheel serves all four corners; the right-hand side is the same wheel turned around.
    const wheel = model.getObjectByName('wheel_FL')!;
    const toHub = new Matrix4().setPosition(this.hubs[0]).invert();
    for (const [name, geometry] of collect(wheel, toHub)) this.wheels.push(add(geometry, materials[name], max * WHEELS, name === 'dull'));

    const ground = contactShadow();
    this.shadow = add(ground.geometry, ground.material, max, false, false);
    this.shadow.renderOrder = 2;
    const flame = exhaustFlame(noise);
    this.flameMaterial = flame.material;
    flame.material.uniforms.uPower.value = 1;
    this.flames = add(flame.geometry, flame.material, max * def.exhausts.length, false, false);
  }

  show(cars: Entry[]) {
    this.rivals = cars.map(({ car, color }) => ({ car, paint: new Color(color), steer: 0, tail: 2.2, flame: 0, before: Array.from({ length: 1 + WHEELS }, () => new Matrix4()), seen: false }));
    if (!cars.length) for (const m of this.meshes()) m.visible = false;
  }

  /** Everything but shadows and flames. */
  get solid() { return [...this.body, ...this.wheels]; }

  private meshes() { return [...this.body, ...this.wheels, this.shadow, this.flames]; }

  sync(alpha: number, dt: number, camera: PerspectiveCamera, player: Vector3, haze: HeatHaze) {
    if (!this.rivals.length) return;
    this.time += dt;
    this.flameMaterial.uniforms.uTime.value = this.time;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.part.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let n = 0, w = 0, f = 0;
    for (const r of this.rivals) {
      const { car } = r;
      const lock = lerp(0.5, 0.13, smoothstep(5, 60, Math.abs(car.speed)));
      r.steer = damp(r.steer, car.drifting ? -car.slipAngle * 0.85 : car.steer * lock, 16, dt);
      r.tail = damp(r.tail, car.braking ? 11 : 2.2, 22, dt);
      r.flame = damp(r.flame, car.nitroActive ? 0.9 + Math.random() * 0.25 : 0, 18, dt);

      this.position.lerpVectors(car.prevPosition, car.position, alpha);
      const near = this.position.distanceTo(player) < SHADOW_REACH;
      this.bounds.center.copy(this.position);
      if (!near && (this.position.distanceTo(camera.position) > DRAW_DISTANCE || !this.frustum.intersectsSphere(this.bounds))) { r.seen = false; continue; }
      this.rotation.slerpQuaternions(car.prevRotation, car.rotation, alpha);
      this.up.set(0, 1, 0).applyQuaternion(this.rotation);
      this.position.addScaledVector(this.up, -SPEC.rideHeight);
      this.root.makeRotationFromQuaternion(this.rotation).setPosition(this.position);
      if (!r.seen) r.before[0].copy(this.root);
      for (const m of this.body) { m.setMatrixAt(n, this.root); r.before[0].toArray(m.geometry.getAttribute('aBefore').array, n * 16); }
      r.before[0].copy(this.root);
      this.shadow.setMatrixAt(n, layOnRoad(this.part, car.wheels).premultiply(this.root));
      this.paint.setColorAt(n, r.paint);
      this.tail.setColorAt(n, this.color.setRGB(r.tail, r.tail * 0.02, r.tail * 0.012));
      n++;
      for (let i = 0; i < WHEELS; i++) {
        const right = i % 2 === 1, hub = this.hubs[i], turn = (i < 2 ? -r.steer : 0) + (right ? Math.PI : 0);
        this.part.makeRotationY(turn).setPosition(hub.x, SPEC.wheelRadius + car.wheels[i].offset, hub.z);
        this.part.multiply(this.spin.makeRotationX(right ? -car.wheels[i].spin : car.wheels[i].spin)).premultiply(this.root);
        const before = r.before[1 + i];
        if (!r.seen) before.copy(this.part);
        for (const m of this.wheels) { m.setMatrixAt(w, this.part); before.toArray(m.geometry.getAttribute('aBefore').array, w * 16); }
        before.copy(this.part);
        w++;
      }
      r.seen = true;
      const heat = r.flame > 0.03 ? 0.012 + 0.03 * r.flame : 0.012 * car.throttle;
      if (near && heat > 0.003) {
        // Two plumes stand in for up to four pipes.
        const [e, last] = [this.def.exhausts[0], this.def.exhausts[this.def.exhausts.length - 1]];
        this.back.set(0, 0, -1).applyQuaternion(this.rotation);
        for (const p of [e, last]) haze.plume(this.bounds.center.set(...p).applyMatrix4(this.root), this.back, heat, 2.6);
      }
      if (r.flame > 0.03) {
        for (const e of this.def.exhausts) {
          this.part.makeScale(1, 1, r.flame).setPosition(...e).premultiply(this.root);
          this.flames.setMatrixAt(f++, this.part);
        }
      }
    }
    for (const m of this.meshes()) {
      m.count = m === this.flames ? f : this.wheels.includes(m) ? w : n;
      m.visible = m.count > 0;
      if (!m.visible) continue;
      m.instanceMatrix.needsUpdate = true;
      const before = m.geometry.getAttribute('aBefore');
      if (before) before.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
}

/** Merges everything under `part` into one geometry per shared material, relative to `space`. */
function collect(part: Object3D, space: Matrix4) {
  const groups = new Map<string, BufferGeometry[]>();
  const v = new Vector3(), tint = new Color();
  part.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const look = LOOK[(o.material as Material).name];
    if (!look) throw new Error(`Unknown material "${(o.material as Material).name}" in a light car model`);
    const matrix = new Matrix4().multiplyMatrices(space, o.matrixWorld), from = o.geometry as BufferGeometry;
    const { position, normal, color } = from.attributes, n = position.count;
    const p = new Float32Array(n * 3), q = new Float32Array(n * 3), c = new Float32Array(n * 3);
    tint.set(look.color);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(position as BufferAttribute, i).applyMatrix4(matrix).toArray(p, i * 3);
      v.fromBufferAttribute(normal as BufferAttribute, i).transformDirection(matrix).toArray(q, i * 3);
      c[i * 3] = color.getX(i) * tint.r; c[i * 3 + 1] = color.getY(i) * tint.g; c[i * 3 + 2] = color.getZ(i) * tint.b;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(p, 3)); g.setAttribute('normal', new BufferAttribute(q, 3)); g.setAttribute('color', new BufferAttribute(c, 3));
    if (look.into === 'paint') g.setAttribute(FLAKE_ATTRIBUTE, g.getAttribute('position'));
    g.setIndex(Array.from(from.index!.array));
    groups.set(look.into, [...(groups.get(look.into) ?? []), g]);
  });
  return new Map([...groups].map(([name, list]) => [name, mergeGeometries(list)]));
}
