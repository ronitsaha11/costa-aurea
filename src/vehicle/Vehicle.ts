import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { approach, clamp, clamp01, damp, lerp, smoothstep } from '../core/math';
import { FIXED_DT, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { Goal } from '../net/RemoteCar';
import type { Projection, SurfaceType, Track } from '../track/Track';
import type { VehicleControls } from './VehicleControls';
import { gripAt, VEHICLE_SPEC as SPEC } from './VehicleSpec';

export interface WheelState {
  /** Suspension compression in metres, relative to rest. */
  offset: number;
  spin: number;
  grounded: boolean;
  surface: SurfaceType;
  /** 0..1 how hard the tyre is sliding; drives smoke, skid marks and squeal. */
  slip: number;
  contact: Vector3;
}

const UP = new Vector3(0, 1, 0);
const WHEEL_COUNT = 4;
const MAX_RESPAWN_TILT = 0.35;
/** A friend's car this far from where it should be is moved there at once; nearer, it is steered there. */
const JUMP = 12;

/**
 * Arcade vehicle on a real rigid body. Suspension is four spring/damper struts; tyres are two
 * controllers (sideways grip and yaw rate) with force limits, so handling is predictable and tunable
 * while impacts, crests and weight transfer stay physical.
 *
 * Local axes: +Z forward, +Y up, -X right.
 */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  readonly prevPosition = new Vector3();
  readonly prevRotation = new Quaternion();
  readonly velocity = new Vector3();
  readonly forward = new Vector3(0, 0, 1);
  readonly right = new Vector3(-1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  readonly projection: Projection = { index: -1, t: 0, s: 0, lateral: 0 };
  /** Front-left, front-right, rear-left, rear-right. */
  readonly wheels: WheelState[] = Array.from({ length: WHEEL_COUNT }, () => ({
    offset: 0, spin: 0, grounded: true, surface: 'road' as SurfaceType, slip: 0, contact: new Vector3(),
  }));

  /** Speed along the nose, m/s; negative in reverse. */
  speed = 0;
  steer = 0;
  throttle = 0;
  braking = false;
  drifting = false;
  /** -1 left, 1 right while drifting. */
  driftDirection = 0;
  /** Angle between nose and travel, radians; positive when the nose points right of travel. */
  slipAngle = 0;
  nitro = 1;
  nitroActive = false;
  grounded = true;
  /** Seconds of the current drift. */
  driftTime = 0;
  /** Speed change from the last contact this step, m/s; consumers read it to play impacts. */
  impact = 0;
  readonly impactPoint = new Vector3();
  touchingBarrier = false;
  touchingCar = false;
  /** Held on the grid: the engine revs but the car stays put. */
  held = false;
  /** Lets a race move a respawn away from other cars. Receives and returns lap distance and lateral. */
  findSpot: (s: number, lateral: number) => { s: number; lateral: number } = (s, lateral) => ({ s, lateral });

  /** Driven by news from another computer. */
  private guided = false;
  private driftRelease = 0;
  /** 0 right after a slide, 1 when tyres are fully hooked up again. */
  private gripBlend = 1;
  private stuckTime = 0;
  /** Seconds left in which the car still counts as being against a barrier. */
  private wallTime = 0;
  private readonly expected = new Vector3();
  private readonly normal = new Vector3();
  private readonly planeForward = new Vector3();
  private readonly planeRight = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly turn = new Quaternion();
  private readonly wheelProjections: Projection[] = this.wheels.map(() => ({ index: -1, t: 0, s: 0, lateral: 0 }));
  private readonly wheelLocal: Vector3[];
  private readonly prevCompression = [0, 0, 0, 0];
  private readonly spring: number;
  private readonly damper: number;
  private readonly strutLength: number;

  constructor(private readonly physics: PhysicsWorld, private readonly track: Track) {
    const { mass, inertia, halfExtents, suspension, gravity, rideHeight } = SPEC;
    const round = 0.12;
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setAdditionalMassProperties(mass, { x: 0, y: 0, z: 0 },
          { x: inertia.pitch, y: inertia.yaw, z: inertia.roll }, { x: 0, y: 0, z: 0, w: 1 })
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(halfExtents.x - round, halfExtents.y - round, halfExtents.z - round, round)
        .setTranslation(0, SPEC.colliderLift, 0)
        .setDensity(0).setFriction(0.04).setRestitution(0.12),
      this.body,
    );
    const omega = 2 * Math.PI * suspension.frequency, corner = mass / WHEEL_COUNT;
    this.spring = corner * omega * omega;
    this.damper = 2 * suspension.damping * corner * omega;
    // Strut mounts sit at the centre of mass, so roll and pitch come from tyre forces alone.
    this.strutLength = rideHeight + (corner * gravity) / this.spring;
    const hx = SPEC.trackWidth / 2, hz = SPEC.wheelBase / 2;
    this.wheelLocal = [new Vector3(hx, 0, hz), new Vector3(-hx, 0, hz), new Vector3(hx, 0, -hz), new Vector3(-hx, 0, -hz)];
  }

  /** Places the car on the track, stationary or already rolling. */
  placeAt(s: number, lateral = 0, speed = 0) {
    this.track.pointAt(s, lateral, this.position);
    const heading = this.track.headingAt(s);
    this.track.project(this.position.x, this.position.z, -1, this.projection);
    this.track.normalAt(this.projection, this.normal);
    this.rotation.setFromUnitVectors(UP, this.normal).multiply(new Quaternion().setFromAxisAngle(UP, heading));
    this.position.addScaledVector(this.normal, SPEC.rideHeight);
    this.velocity.set(0, 0, speed).applyQuaternion(this.rotation);
    this.body.setTranslation(this.position, true);
    this.body.setRotation(this.rotation, true);
    this.body.setLinvel(this.velocity, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPosition.copy(this.position);
    this.prevRotation.copy(this.rotation);
    this.wallTime = this.steer = this.slipAngle = this.driftTime = this.stuckTime = this.driftRelease = this.driftDirection = 0;
    this.drifting = this.nitroActive = false;
    this.gripBlend = 1;
    this.prevCompression.fill(SPEC.gravity * SPEC.mass / WHEEL_COUNT / this.spring);
    this.wheelProjections.forEach((p) => (p.index = -1));
    this.readAxes();
    this.speed = speed;
    this.setGhost(false);
  }

  respawn() {
    const limit = this.track.halfWidth - 3;
    const spot = this.findSpot(this.projection.s, clamp(this.projection.lateral, -limit, limit));
    this.placeAt(spot.s, spot.lateral, 12);
  }

  /** Takes the car out of the simulation, or brings it back. */
  setEnabled(on: boolean) {
    this.body.setEnabled(on);
  }

  /** A ghost can be driven through. */
  setGhost(on: boolean) {
    if (this.collider.isSensor() !== on) this.collider.setSensor(on);
  }

  private readAxes() {
    this.forward.set(0, 0, 1).applyQuaternion(this.rotation);
    this.up.set(0, 1, 0).applyQuaternion(this.rotation);
    this.right.set(-1, 0, 0).applyQuaternion(this.rotation);
  }

  /** Apply forces for the coming physics step. Call before PhysicsWorld.step(). */
  preStep(controls: VehicleControls) {
    const dt = FIXED_DT;
    const { mass } = SPEC;
    this.guided = false;
    this.prevPosition.copy(this.position);
    this.prevRotation.copy(this.rotation);
    this.track.normalAt(this.projection, this.normal);

    const groundedWheels = this.applySuspension(dt);
    this.grounded = groundedWheels > 0;
    const contact = groundedWheels / WHEEL_COUNT;

    const f = this.planeForward.copy(this.forward).addScaledVector(this.normal, -this.forward.dot(this.normal)).normalize();
    const r = this.planeRight.crossVectors(f, this.normal).normalize();
    const vf = this.velocity.dot(f), vr = this.velocity.dot(r);
    const planar = Math.hypot(vf, vr);
    this.speed = vf;
    this.slipAngle = planar > 3 ? Math.atan2(-vr, Math.max(Math.abs(vf), 0.01)) : 0;

    // Analogue-feeling steering from digital keys; slightly calmer at speed.
    const target = clamp(controls.steer, -1, 1);
    const releasing = Math.abs(target) < Math.abs(this.steer) || target * this.steer < 0;
    const calm = lerp(1, 0.8, smoothstep(20, 85, planar));
    this.steer = approach(this.steer, target, (releasing ? SPEC.steerRelease : SPEC.steerAttack) * calm * dt);
    this.throttle = damp(this.throttle, clamp01(controls.throttle), 14, dt);

    const offRoad = this.wheels.reduce((sum, w) => sum + (w.surface === 'verge' && w.grounded ? 0.25 : 0), 0);
    const surfaceGrip = lerp(1, SPEC.verge.grip, offRoad);

    this.updateDriftState(controls, planar, vf, dt);
    this.updateNitro(controls, vf, dt);

    let along = this.longitudinalAccel(controls, vf, offRoad);
    let across = 0;
    let yawRight: number;

    if (this.drifting) {
      const d = SPEC.drift, dir = this.driftDirection, into = this.steer * dir;
      // The slide's path leans towards the road's own direction, so a drift follows the bend it is in.
      const astray = this.angleToRoad(this.velocity);
      const guide = Math.abs(astray) < 1.2 ? astray * dir * SPEC.assist.driftGuide * planar : 0;
      const pathAccel = clamp(d.turnAccel + d.turnRange * into + guide, 1.5, d.turnAccel + d.turnRange) * surfaceGrip * (gripAt(planar) / SPEC.gripAccel);
      const wanted = d.angle + d.angleRange * into + (controls.handbrake ? 0.12 : 0);
      const angle = this.slipAngle * dir;
      const pathRate = pathAccel / Math.max(planar, 8);
      yawRight = dir * clamp(pathRate + d.yawGain * (wanted - angle), -d.maxYawRate, d.maxYawRate);
      // Forces act relative to the direction of travel, so the slide angle never changes the line.
      const cos = Math.cos(this.slipAngle), sin = Math.sin(this.slipAngle);
      const push = along * 0.86 - Math.abs(angle) * 3.2;
      const turn = pathAccel * dir;
      along = push * cos + turn * sin;
      across = -push * sin + turn * cos;
      this.gripBlend = 0;
    } else {
      this.gripBlend = Math.min(1, this.gripBlend + dt / 0.55);
      const limit = gripAt(planar) * surfaceGrip;
      const rate = SPEC.gripRate * lerp(0.35, 1, this.gripBlend);
      const braking = controls.brake > 0 && vf > 5 ? 1.08 : 1;
      const maxRate = Math.min(Math.abs(vf) / SPEC.minTurnRadius, (limit * 0.96 * braking) / Math.max(planar, 1));
      // Tyres pull the nose back towards the direction of travel when the car is sliding.
      const align = Math.abs(this.slipAngle) > 0.09 ? -this.slipAngle * 2.4 : 0;
      yawRight = clamp(this.steer * maxRate * Math.sign(vf || 1) + this.assistYaw(vf), -maxRate, maxRate) + (vf > 0 ? align : 0);
      across = clamp(-vr * rate, -limit * 1.15, limit * 1.15) + this.wallRelease();
      along -= Math.abs(across) * 0.045 * Math.sign(vf);
      // Give back most of the speed a slide would scrub, so exiting a drift feels rewarding.
      if (this.gripBlend < 1 && vf > 10) along += Math.abs(across) * Math.abs(Math.sin(this.slipAngle)) * 0.9;
    }

    if (contact > 0) {
      // Tyre forces act below the centre of mass, which produces dive, squat and body roll.
      const low = this.tmp2.copy(this.position).addScaledVector(this.up, -0.16);
      this.tmp.copy(f).multiplyScalar(along).addScaledVector(r, across).multiplyScalar(mass * contact * dt);
      this.body.applyImpulseAtPoint(this.tmp, low, true);
      const omega = this.body.angvel();
      const yawNow = -(omega.x * this.normal.x + omega.y * this.normal.y + omega.z * this.normal.z);
      const yawAccel = clamp((yawRight - yawNow) * SPEC.yawResponse, -22, 22) * contact;
      this.tmp.copy(this.normal).multiplyScalar(-yawAccel * SPEC.inertia.yaw * dt);
      this.body.applyTorqueImpulse(this.tmp, true);
      this.tmp.copy(this.normal).multiplyScalar(-SPEC.downforce * planar * planar * mass * dt);
      this.body.applyImpulse(this.tmp, true);
    } else {
      // Airborne: gently level the car with the road so landings are always recoverable.
      this.tmp.crossVectors(this.up, this.normal).multiplyScalar(9000 * dt);
      const omega = this.body.angvel();
      this.tmp.x -= omega.x * 2600 * dt; this.tmp.z -= omega.z * 2600 * dt;
      this.body.applyTorqueImpulse(this.tmp, true);
    }

    const v = this.body.linvel();
    this.expected.set(v.x, v.y - SPEC.gravity * dt, v.z);
    this.updateWheels(vf, planar, controls, dt);
  }

  /**
   * Takes the place of preStep for a friend's car: heads for where that car is on its own computer.
   * It stays a solid body in between, so bumping into it feels like bumping into any other car.
   */
  follow(goal: Goal | null) {
    const dt = FIXED_DT;
    this.guided = true;
    this.prevPosition.copy(this.position);
    this.prevRotation.copy(this.rotation);
    if (goal && this.position.distanceToSquared(goal.position) > JUMP * JUMP) {
      this.prevPosition.copy(this.position.copy(goal.position));
      this.prevRotation.copy(this.rotation.copy(goal.rotation));
      this.body.setTranslation(this.position, true);
      this.body.setRotation(this.rotation, true);
      this.velocity.copy(goal.velocity);
      this.readAxes();
      this.track.project(this.position.x, this.position.z, -1, this.projection);
      this.wheelProjections.forEach((p) => (p.index = -1));
    }
    this.track.normalAt(this.projection, this.normal);
    this.grounded = this.applySuspension(dt, false) > 0;
    const v = this.tmp.set(0, 0, 0), turn = this.tmp2.set(0, 0, 0);
    if (goal) {
      v.copy(goal.position).sub(this.position).multiplyScalar(9).clampLength(0, 18).add(goal.velocity);
      const q = this.turn.copy(this.rotation).invert().premultiply(goal.rotation);
      turn.set(q.x, q.y, q.z).multiplyScalar(2 * 12 * Math.sign(q.w || 1)).clampLength(0, 8);
      turn.y += goal.yawRate;
    }
    // The coming step adds gravity, which the news already accounts for.
    this.body.setLinvel({ x: v.x, y: v.y + SPEC.gravity * dt, z: v.z }, true);
    this.body.setAngvel(turn, true);
    this.expected.copy(v);
    const vf = v.dot(this.forward), vr = v.dot(this.right), planar = Math.hypot(vf, vr);
    this.speed = vf;
    this.slipAngle = planar > 3 ? Math.atan2(-vr, Math.max(Math.abs(vf), 0.01)) : 0;
    this.steer = goal?.steer ?? 0;
    this.throttle = goal?.throttle ?? 0;
    this.braking = goal?.braking ?? true;
    this.drifting = goal?.drifting ?? false;
    this.nitroActive = goal?.nitro ?? false;
    this.updateWheels(vf, planar, { steer: this.steer, throttle: this.throttle, brake: this.braking ? 0.8 : 0, handbrake: goal?.locked ?? false, nitro: this.nitroActive }, dt);
  }

  /** Read results back. Call after PhysicsWorld.step(). */
  postStep() {
    const t = this.body.translation(), q = this.body.rotation(), v = this.body.linvel();
    this.position.set(t.x, t.y, t.z);
    this.rotation.set(q.x, q.y, q.z, q.w);
    this.velocity.set(v.x, v.y, v.z);
    this.readAxes();
    this.track.project(this.position.x, this.position.z, this.projection.index, this.projection);

    // Any velocity change our own forces do not explain came from a contact.
    const unexplained = this.tmp.copy(this.velocity).sub(this.expected).length();
    this.touchingBarrier = this.touchingCar = false;
    if (unexplained > 0.02) this.findContact();
    this.impact = this.touchingBarrier || this.touchingCar ? unexplained : 0;
    if (this.touchingBarrier) this.wallTime = 0.15;
    // Its own computer decides when a friend's car goes back to the road.
    if (this.guided) return;

    const { barrierLeft, barrierRight } = this.track;
    const lateral = this.projection.lateral;
    const outside = lateral > this.track.valueAt(barrierRight, this.projection.s) + 1.5
      || lateral < -this.track.valueAt(barrierLeft, this.projection.s) - 1.5;
    const height = this.position.y - this.track.heightAt(this.projection);
    const lost = this.up.dot(this.normal) < MAX_RESPAWN_TILT || height < -2 || height > 12;
    this.stuckTime = lost ? this.stuckTime + FIXED_DT : 0;
    if (outside || this.stuckTime > 1.2 || !Number.isFinite(this.position.x)) this.respawn();
  }

  /** Finds what this car is touching and stores the deepest contact in world space. */
  private findContact() {
    const { world } = this.physics;
    let deepest = 0.012;
    world.contactPairsWith(this.collider, (other) => {
      // Barriers are fixed colliders without a body; anything with a body is another car.
      const isCar = other.parent() !== null;
      world.contactPair(this.collider, other, (manifold, flipped) => {
        for (let i = 0; i < manifold.numContacts(); i++) {
          const dist = manifold.contactDist(i);
          if (dist < 0.012) { if (isCar) this.touchingCar = true; else this.touchingBarrier = true; }
          if (dist >= deepest) continue;
          const p = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i);
          if (!p) continue;
          deepest = dist;
          this.impactPoint.set(p.x, p.y + SPEC.colliderLift, p.z).applyQuaternion(this.rotation).add(this.position);
        }
      });
    });
  }

  /** Reads the ground under each wheel and, unless `push` is off, holds the car up. Returns how many wheels touch. */
  private applySuspension(dt: number, push = true) {
    let grounded = 0;
    const omega = this.body.angvel();
    for (let i = 0; i < WHEEL_COUNT; i++) {
      const wheel = this.wheels[i], p = this.wheelProjections[i];
      const arm = this.tmp.copy(this.wheelLocal[i]).applyQuaternion(this.rotation);
      const wx = this.position.x + arm.x, wy = this.position.y + arm.y, wz = this.position.z + arm.z;
      this.track.project(wx, wz, p.index >= 0 ? p.index : this.projection.index, p);
      const ground = this.track.heightAt(p);
      const upness = Math.max(this.up.dot(this.normal), 0);
      const compression = upness > 0.3 ? this.strutLength - (wy - ground) / upness : 0;
      wheel.surface = this.track.surfaceAt(p);
      wheel.contact.set(wx, ground, wz);
      wheel.grounded = compression > 0;
      const rest = this.strutLength - SPEC.rideHeight;
      wheel.offset = clamp(compression - rest, -SPEC.suspension.travel, SPEC.suspension.travel * 0.6);
      if (compression <= 0) { this.prevCompression[i] = 0; continue; }
      grounded++;
      if (!push) continue;
      const vx = this.velocity.x + omega.y * arm.z - omega.z * arm.y;
      const vy = this.velocity.y + omega.z * arm.x - omega.x * arm.z;
      const vz = this.velocity.z + omega.x * arm.y - omega.y * arm.x;
      const closing = -(vx * this.normal.x + vy * this.normal.y + vz * this.normal.z);
      const bump = Math.max(0, compression - SPEC.suspension.travel) * this.spring * 6;
      const force = Math.max(0, compression * this.spring + closing * this.damper + bump);
      this.prevCompression[i] = compression;
      this.tmp2.set(wx, wy, wz);
      this.body.applyImpulseAtPoint(this.tmp.copy(this.normal).multiplyScalar(force * dt), this.tmp2, true);
    }
    return grounded;
  }

  /** Angle from the road's direction to `v`, radians; positive when `v` points left of the road. */
  private angleToRoad(v: Vector3) {
    const off = Math.atan2(v.x, v.z) - this.track.headingAt(this.projection.s);
    return Math.atan2(Math.sin(off), Math.cos(off));
  }

  /** Yaw rate that keeps the car tidy on the road; see SPEC.assist. */
  private assistYaw(vf: number) {
    if (vf < 6) return 0;
    const a = SPEC.assist, { s } = this.projection;
    const angle = this.angleToRoad(this.forward);
    const strength = 1 - smoothstep(a.maxAngle * 0.6, a.maxAngle, Math.abs(angle));
    const follow = this.track.valueAt(this.track.curvature, s) * vf * a.follow;
    return strength * (follow + angle * a.straighten * lerp(1, a.held, Math.abs(this.steer)));
  }

  /** Turning away from a barrier swings the tail into it, which would pin the car; this frees it. */
  private wallRelease() {
    if (this.wallTime <= 0) return 0;
    this.wallTime -= FIXED_DT;
    const away = -Math.sign(this.projection.lateral);
    return this.steer * away > 0.1 ? away * SPEC.assist.wallRelease * Math.abs(this.steer) : 0;
  }

  private updateDriftState(controls: VehicleControls, planar: number, vf: number, dt: number) {
    const d = SPEC.drift;
    if (!this.drifting) {
      if (controls.handbrake && Math.abs(controls.steer) > 0.25 && vf > d.minSpeed && this.grounded) {
        this.drifting = true;
        this.driftDirection = Math.sign(controls.steer);
        this.driftTime = this.driftRelease = 0;
      }
      return;
    }
    this.driftTime += dt;
    const into = controls.steer * this.driftDirection;
    // Steering out, coasting straight, or being slow ends the slide; holding handbrake sustains it.
    if (into < -0.3) this.driftRelease += dt * 1.6;
    else if (into < 0.15 && !controls.handbrake) this.driftRelease += dt;
    else this.driftRelease = 0;
    const hitWall = this.touchingBarrier && this.impact > 3;
    if (this.driftRelease > d.release || planar < d.minSpeed * 0.7 || hitWall) {
      this.drifting = false;
      this.driftDirection = 0;
    }
  }

  private updateNitro(controls: VehicleControls, vf: number, dt: number) {
    const n = SPEC.nitro;
    // A small reserve is needed to re-light, so an empty tank does not stutter.
    const enough = this.nitroActive ? this.nitro > 0 : this.nitro > 0.08;
    this.nitroActive = controls.nitro && enough && vf > 2 && controls.brake < 0.1;
    if (this.nitroActive) this.nitro -= n.drain * dt;
    else this.nitro += (n.regen + (this.drifting ? n.driftGain * clamp01(Math.abs(this.slipAngle) / 0.5) : 0)) * dt;
    this.nitro = clamp01(this.nitro);
  }

  private longitudinalAccel(controls: VehicleControls, vf: number, offRoad: number) {
    const speed = Math.abs(vf);
    if (this.held) { this.braking = true; return -vf * 10; }
    let a = -Math.sign(vf) * (SPEC.drag * speed * speed + Math.min(speed, 1) * SPEC.rolling);
    a -= Math.sign(vf) * SPEC.verge.drag * offRoad * smoothstep(8, 40, speed);
    const throttle = this.nitroActive ? 1 : this.throttle;
    this.braking = false;
    if (controls.brake > 0.05 && throttle < 0.95) {
      if (vf > 0.8) { a -= SPEC.brakeDecel * controls.brake; this.braking = true; }
      else a -= SPEC.reverseAccel * controls.brake * clamp01(1 + vf / SPEC.reverseSpeed);
    } else if (throttle > 0.02) {
      a += vf < -0.5 ? SPEC.brakeDecel * throttle : Math.min(SPEC.engineAccel, SPEC.enginePower / Math.max(speed, 1)) * throttle;
    } else {
      a -= Math.sign(vf) * SPEC.coastDecel * Math.min(speed, 1);
    }
    if (controls.handbrake && !this.drifting) a -= Math.sign(vf) * SPEC.handbrakeDecel * Math.min(speed, 1);
    if (this.nitroActive) a += SPEC.nitro.accel * Math.max(0, 1 - (speed / SPEC.nitro.topSpeed) ** 5);
    return a;
  }

  private updateWheels(vf: number, planar: number, controls: VehicleControls, dt: number) {
    const slide = clamp01((Math.abs(this.slipAngle) - 0.12) / 0.35) * smoothstep(6, 16, planar);
    const launch = this.throttle > 0.8 && vf > 0.5 && vf < 9 ? 0.7 : 0;
    const locked = controls.handbrake && vf > 4;
    this.wheels.forEach((wheel, i) => {
      const rear = i >= 2;
      const spin = (rear && locked ? 0 : vf) + (rear && this.drifting ? 12 : 0) + (rear ? launch * 14 : 0);
      wheel.spin += (spin / SPEC.wheelRadius) * dt;
      const hardBrake = controls.brake > 0.9 && vf > 25 ? 0.35 : 0;
      wheel.slip = wheel.grounded ? clamp01(rear ? Math.max(slide, launch, locked ? 0.8 : 0, hardBrake) : Math.max(slide * 0.55, hardBrake)) : 0;
    });
  }
}
