import { Group, InstancedMesh, Matrix4, Mesh, type ShaderMaterial, Vector3 } from 'three';
import { damp } from '../core/math';
import type { Track } from '../track/Track';
import type { CarView } from '../vehicle/CarView';
import type { Vehicle } from '../vehicle/Vehicle';
import type { World } from '../world/World';
import { contactShadow, exhaustFlame, layOnRoad } from './carMaterials';
import { Particles } from './Particles';
import { SkidMarks } from './SkidMarks';

/** Puffs each wheel gives off per second, and how far from the player other cars still smoke. */
const RATE = 60, REACH = 22;

/** Everything cars throw off: tyre smoke, dust, spray, sparks, rubber, exhaust flame, hot air, contact shadow. */
export class CarEffects {
  private readonly spray: Particles;
  private readonly sparks: Particles;
  private readonly skids: SkidMarks;
  private readonly flame: ShaderMaterial;
  private readonly flameGroup = new Group();
  private readonly jets: InstancedMesh;
  private readonly blob: Mesh;
  private exhausts: [number, number, number][] = [];
  private power = 0;
  private heat = 0;
  private emitDebt = 0;
  private time = 0;
  private readonly at = new Vector3();
  private readonly back = new Vector3();
  private readonly focus = new Vector3();

  constructor(private readonly world: World, private readonly track: Track, private readonly density: number) {
    const { scene, noise } = world;
    this.spray = new Particles(Math.round(260 * density), noise.detail, false);
    this.sparks = new Particles(120, noise.detail, true);
    this.skids = new SkidMarks(Math.round(1400 * density));
    scene.add(this.spray.mesh, this.sparks.mesh, this.skids.mesh);

    const flame = exhaustFlame(noise);
    this.flame = flame.material;
    this.jets = new InstancedMesh(flame.geometry, this.flame, 4);
    this.jets.frustumCulled = false;
    this.flameGroup.add(this.jets);

    const ground = contactShadow();
    this.blob = new Mesh(ground.geometry, ground.material);
    this.blob.renderOrder = 2;
    this.blob.matrixAutoUpdate = false;
  }

  /** Moves the flames and the contact shadow to another car. */
  attach(view: CarView) {
    const exhausts = (this.exhausts = view.def.exhausts);
    exhausts.forEach((e, i) => this.jets.setMatrixAt(i, new Matrix4().makeTranslation(...e)));
    this.jets.count = exhausts.length;
    this.jets.instanceMatrix.needsUpdate = true;
    this.flameGroup.visible = false;
    view.root.add(this.flameGroup, this.blob);
  }

  /** For a car standing still in the garage. */
  rest() {
    this.blob.matrix.identity();
    this.flameGroup.visible = false;
  }

  /** A new race starts in clean air. */
  clear() { this.world.smoke.clear(); }

  /** `car` is the player's and `view` what is drawn of it; `others` are the opponents. */
  update(car: Vehicle, view: CarView, others: Vehicle[], dt: number, impact: number) {
    const { world: { smoke } } = this, v = car.velocity;
    this.time += dt;
    layOnRoad(this.blob.matrix, car.wheels);
    this.power = damp(this.power, car.nitroActive ? 0.85 + Math.random() * 0.3 : 0, 18, dt);
    this.flame.uniforms.uTime.value = this.time;
    this.flame.uniforms.uPower.value = this.power;
    this.flameGroup.visible = this.power > 0.02;
    this.hotAir(car, view, dt);
    this.skids.update(car.wheels);

    this.emitDebt = Math.min(this.emitDebt + dt * RATE * this.density, 6);
    const rounds = Math.floor(this.emitDebt);
    this.emitDebt -= rounds;
    for (let i = 0; i < rounds; i++) this.throwUp(car, i / rounds * dt);
    if (rounds) for (const o of others) if (o.position.distanceToSquared(car.position) < REACH * REACH) for (let i = 0; i < rounds; i++) this.throwUp(o, i / rounds * dt);

    if (impact > 0.8) {
      const n = Math.min(26, 3 + impact * 1.6);
      for (let i = 0; i < n; i++) {
        const r = () => (Math.random() - 0.5) * 7;
        this.sparks.emit(car.impactPoint, v.x * 0.55 + r(), 1 + Math.random() * 4.5, v.z * 0.55 + r(),
          { life: 0.35 + Math.random() * 0.4, size: 0.022, grow: 0, color: [5, 2.2, 0.7], alpha: 1, gravity: 11, streak: 0.028 });
      }
    }
    // The cloud trails the car, so most of the grid lies behind it.
    this.focus.copy(car.position).addScaledVector(car.forward, -6);
    smoke.update(dt, this.focus, Math.min(...car.wheels.map((w) => w.contact.y)));
    this.spray.update(dt);
    this.sparks.update(dt);
  }

  /** One puff, splash or cloud of dust from every wheel that is doing something. `ago` spreads puffs along the path driven this frame. */
  private throwUp(car: Vehicle, ago: number) {
    const { world: { smoke, ripples, surface }, at, track } = this, v = car.velocity, speed2 = v.lengthSq(), r = (n: number) => (Math.random() - 0.5) * n;
    const { s, lateral } = car.projection, h = track.headingAt(s), sin = Math.sin(h), cos = Math.cos(h);
    car.wheels.forEach((w, i) => {
      if (!w.grounded) return;
      at.copy(w.contact).addScaledVector(v, -ago);
      const dx = at.x - car.position.x, dz = at.z - car.position.z, water = speed2 > 4 ? surface.waterAt(s + dx * sin + dz * cos, lateral - dx * cos + dz * sin) : 0;
      if (water > 0) {
        const fast = Math.min(1, speed2 / 1600);
        ripples.near.drop(at.x, at.z, 0.22, -0.02 - 0.03 * fast);
        at.y += 0.06;
        for (let k = 0; k < 1 + fast * 5; k++) {
          // Water leaves sideways from under the tyre.
          const out = (i % 2 ? 1 : -1) * (1 + Math.random() * 2.6) * fast;
          this.spray.emit(at, v.x * (0.35 + Math.random() * 0.4) + car.right.x * out, 0.8 + Math.random() * 3.6 * fast, v.z * (0.35 + Math.random() * 0.4) + car.right.z * out,
            { life: 0.45 + Math.random() * 0.35, size: 0.005 + 0.008 * Math.random(), grow: 0.012, color: [0.95, 0.86, 0.78], alpha: 0.5, gravity: 9.8, streak: 0.012 });
        }
        if (fast > 0.2) smoke.emit(at, v.x * (0.3 + Math.random() * 0.5) + r(3), 0.8, v.z * (0.3 + Math.random() * 0.5) + r(3), { life: 0.6, size: 0.7, grow: 3.4, density: 0.045 * fast, rise: -0.3 });
        return;
      }
      if (w.surface === 'verge' && speed2 > 90) {
        at.y += 0.2;
        smoke.emit(at, v.x * 0.28 + r(2), 0.8 + Math.random(), v.z * 0.28 + r(2), { life: 1.5, size: 0.45, grow: 1.6, density: 0.26, dust: true, rise: 0.3 });
        return;
      }
      if (w.slip < 0.2 || Math.random() > w.slip + 0.35) return;
      at.y += 0.22;
      smoke.emit(at, v.x * 0.5 + r(2.4), 0.5 + Math.random() * 0.9, v.z * 0.5 + r(2.4), { life: 1.5 + Math.random() * 1.1, size: 0.5, grow: 1.7, density: 0.34 + 0.5 * w.slip, rise: 0.9 });
    });
  }

  /** Air wobbles faintly behind working exhausts and violently behind nitro. */
  private hotAir(car: Vehicle, view: CarView, dt: number) {
    const { exhausts, at, back } = this, { root } = view;
    this.heat = damp(this.heat, 0.004 + 0.008 * car.throttle + 0.036 * Math.min(this.power, 1), 7, dt);
    back.set(0, 0, -1).applyQuaternion(root.quaternion);
    root.updateMatrixWorld();
    for (const e of [exhausts[0], exhausts[exhausts.length - 1]]) this.world.air.haze.plume(at.set(...e).applyMatrix4(root.matrixWorld), back, this.heat, 1.6 + 2.6 * this.power);
  }
}
