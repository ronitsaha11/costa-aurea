import { Vector3 } from 'three';
import type { Track } from '../src/track/Track';
import type { Vehicle } from '../src/vehicle/Vehicle';
import { neutralControls, type VehicleControls } from '../src/vehicle/VehicleControls';
import { AutoDriver } from '../src/ai/AutoDriver';
import { FIXED_DT } from '../src/physics/PhysicsWorld';

/**
 * Stand-in for a casual player: keys are fully on or fully off, every decision is late by a human
 * reaction time, and a key is held for at least a short tap. The autopilot steers smoothly and
 * instantly, so it cannot show whether the car is hard to steer by hand; this can.
 */
export class KeyboardDriver {
  private readonly out = neutralControls();
  private readonly queue: { steer: number; brake: number }[] = [];
  private readonly speedJudge: AutoDriver;
  private readonly target = new Vector3();
  private hold = 0;
  private key = 0;
  constructor(private readonly track: Track, private readonly reaction = 0.22, courage = 0.7, private readonly brakes = true) {
    this.speedJudge = new AutoDriver(track, courage);
  }

  update(car: Vehicle): VehicleControls {
    const v = Math.max(car.speed, 0);
    this.track.pointAt(car.projection.s + 8 + v * 0.65, 0, this.target);
    const dx = this.target.x - car.position.x, dz = this.target.z - car.position.z;
    const ahead = dx * car.forward.x + dz * car.forward.z, side = dx * car.right.x + dz * car.right.z;
    // In a slide, people steer by where the car is going, not by where the nose points.
    const error = Math.atan2(side, ahead) + (car.drifting ? car.slipAngle : 0);
    this.hold -= FIXED_DT;
    if (this.hold <= 0) {
      const key = error > 0.035 ? 1 : error < -0.035 ? -1 : 0;
      if (key !== this.key) { this.key = key; this.hold = 0.09; }
    }
    this.queue.push({ steer: this.key, brake: this.brakes && this.speedJudge.update(car).brake > 0.3 ? 1 : 0 });
    const seen = this.queue.length > this.reaction / FIXED_DT ? this.queue.shift()! : this.queue[0];
    this.out.steer = seen.steer; this.out.brake = seen.brake; this.out.throttle = seen.brake ? 0 : 1;
    return this.out;
  }
}
