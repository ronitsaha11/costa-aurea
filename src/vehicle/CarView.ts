import { BufferAttribute, type BufferGeometry, Color, Group, type Material, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, type Object3D, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { damp, lerp, smoothstep } from '../core/math';
import { FLAKE_ATTRIBUTE, flakePaint } from '../fx/flakePaint';
import { MOVING } from '../fx/ObjectVelocity';
import type { Surroundings } from '../fx/Surroundings';
import type { CarDefinition } from './carCatalog';
import type { Vehicle } from './Vehicle';
import { VEHICLE_SPEC as SPEC } from './VehicleSpec';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const TAGS = ['FL', 'FR', 'RL', 'RR'];

export const loadCarModel = async (url: string, onProgress?: (fraction: number) => void): Promise<Object3D> =>
  (await loader.loadAsync(url, (e) => e.total && onProgress?.(e.loaded / e.total))).scene;

/** Where each vertex sits on the car, in metres. Files store positions in a compressed scale of their own. */
function addRestPositions(mesh: Mesh) {
  const g = mesh.geometry as BufferGeometry, p = g.getAttribute('position'), out = new Float32Array(p.count * 3), v = new Vector3();
  for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray(out, i * 3);
  g.setAttribute(FLAKE_ATTRIBUTE, new BufferAttribute(out, 3));
}

/** The visible car: a GLB with named materials and hubs, posed from an interpolated Vehicle. */
export class CarView {
  readonly root = new Group();
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  private readonly hubs: Object3D[] = [];
  private readonly wheels: Object3D[] = [];
  private readonly paint: MeshPhysicalMaterial;
  private readonly tail: MeshStandardMaterial;
  /** 0 solid paint, 1 strong metallic. */
  private readonly flakes = { value: 0 };
  private steer = 0;
  private readonly up = new Vector3();

  private constructor(readonly def: CarDefinition, model: Object3D, surroundings: Surroundings) {
    this.paint = new MeshPhysicalMaterial({
      metalness: 0.55, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.025, vertexColors: true, envMapIntensity: 0.78,
    });
    flakePaint(this.paint, this.flakes);
    this.tail = new MeshStandardMaterial({ color: 0x1a0000, emissive: new Color(1, 0.02, 0.012), emissiveIntensity: 2.2 });
    const std = (o: ConstructorParameters<typeof MeshStandardMaterial>[0]) => new MeshStandardMaterial({ vertexColors: true, ...o });
    const materials: Record<string, Material> = {
      paint: this.paint,
      glass: std({ color: 0x0a0d11, metalness: 0.35, roughness: 0.03, envMapIntensity: 1.5 }),
      gloss: std({ color: 0x08080a, roughness: 0.1, envMapIntensity: 1.1 }),
      matte: std({ color: 0x07070a, roughness: 0.8, side: 2 }),
      carbon: std({ color: 0x15161a, metalness: 0.35, roughness: 0.36 }),
      rim: std({ color: 0x8d9096, metalness: 1, roughness: 0.24, envMapIntensity: 1.3 }),
      tyre: std({ color: 0x0e0e10, roughness: 0.88 }),
      disc: std({ color: 0x7c7c80, metalness: 1, roughness: 0.38 }),
      caliper: std({ color: 0xd99a1c, roughness: 0.35 }),
      chrome: std({ color: 0xb9b2a8, metalness: 1, roughness: 0.16 }),
      light_front: new MeshStandardMaterial({ color: 0x222222, emissive: new Color(0.85, 0.94, 1), emissiveIntensity: 1.7 }),
      light_rear: this.tail,
    };
    for (const name of ['paint', 'glass', 'gloss', 'carbon', 'rim', 'chrome']) surroundings.patch(materials[name]);
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const name = (o.material as Material).name;
      const m = materials[name];
      if (!m) throw new Error(`${def.id}: unknown material "${name}" (see docs/CAR_ASSETS.md)`);
      o.material = m;
      o.castShadow = !name.startsWith('light');
      o.receiveShadow = true;
      o.layers.enable(MOVING);
      if (m === this.paint) addRestPositions(o);
    });
    for (const tag of TAGS) {
      const hub = model.getObjectByName(`hub_${tag}`), wheel = model.getObjectByName(`wheel_${tag}`);
      if (!hub || !wheel) throw new Error(`${def.id}: missing hub_${tag} or wheel_${tag}`);
      this.hubs.push(hub);
      this.wheels.push(wheel);
    }
    this.root.add(model);
    this.setPaint(def.paints[0].id);
  }

  static async load(def: CarDefinition, surroundings: Surroundings) {
    return new CarView(def, await loadCarModel(def.model), surroundings);
  }

  /** Stands the car at the origin of a showroom, front wheels turned towards the viewer. */
  park() {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.hubs.forEach((hub, i) => {
      hub.position.y = SPEC.wheelRadius;
      hub.rotation.y = i < 2 ? 0.32 : 0;
    });
    this.steer = -0.32;
    this.tail.emissiveIntensity = 2.2;
  }

  get paintColor() { return `#${this.paint.color.getHexString()}`; }

  setPaint(id: string) {
    const p = this.def.paints.find((q) => q.id === id) ?? this.def.paints[0];
    this.paint.color.set(p.color);
    this.paint.metalness = 0.25 + p.flake * 0.45;
    this.flakes.value = 0.12 + p.flake * 0.88;
  }

  /** `alpha` blends the last two physics states so motion is smooth at any refresh rate. */
  sync(car: Vehicle, alpha: number, dt: number) {
    this.position.lerpVectors(car.prevPosition, car.position, alpha);
    this.rotation.slerpQuaternions(car.prevRotation, car.rotation, alpha);
    this.up.set(0, 1, 0).applyQuaternion(this.rotation);
    this.root.position.copy(this.position).addScaledVector(this.up, -SPEC.rideHeight);
    this.root.quaternion.copy(this.rotation);

    const lock = lerp(0.5, 0.13, smoothstep(5, 60, Math.abs(car.speed)));
    // Mid-slide the front wheels point where the car is going, like a driver on opposite lock.
    const wanted = car.drifting ? -car.slipAngle * 0.85 + car.steer * 0.12 : car.steer * lock;
    this.steer = damp(this.steer, wanted, 16, dt);
    this.hubs.forEach((hub, i) => {
      const wheel = car.wheels[i];
      hub.position.y = SPEC.wheelRadius + wheel.offset;
      if (i < 2) hub.rotation.y = -this.steer;
      this.wheels[i].rotation.x = wheel.spin;
    });
    this.tail.emissiveIntensity = damp(this.tail.emissiveIntensity, car.braking ? 11 : 2.2, 22, dt);
  }
}
