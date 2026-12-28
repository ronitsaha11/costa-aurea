import { AutoDriver } from '../src/ai/AutoDriver';
import { FIXED_DT, PhysicsWorld, initPhysics } from '../src/physics/PhysicsWorld';
import { Track } from '../src/track/Track';
import { costaAurea } from '../src/track/tracks/costaAurea';
import { Vehicle } from '../src/vehicle/Vehicle';
import type { VehicleControls } from '../src/vehicle/VehicleControls';
import { VEHICLE_SPEC } from '../src/vehicle/VehicleSpec';

export { FIXED_DT };
export async function createRig() {
  await initPhysics();
  const track = new Track(costaAurea);
  const physics = new PhysicsWorld(VEHICLE_SPEC.gravity);
  physics.addBarriers(track);
  const car = new Vehicle(physics, track);
  car.placeAt(track.startS);
  const step = (controls: VehicleControls) => { car.preStep(controls); physics.step(); car.postStep(); };
  const run = (seconds: number, controls: VehicleControls, each?: (t: number) => void) => {
    for (let t = 0; t < seconds; t += FIXED_DT) { step(controls); each?.(t); }
  };
  return { track, physics, car, step, run, driver: new AutoDriver(track) };
}
